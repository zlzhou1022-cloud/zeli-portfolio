import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { reportInfraFailure } from "@/lib/alert";
import { buildSystemPrompt, LING_PROMPT_VERSION } from "@/lib/ling/prompt";
import { buildPageContext } from "@/lib/ling/page-context";
import { buildSaveContext } from "@/lib/ling/save-context";
import { Redis } from "@upstash/redis";
import { headers } from "next/headers";
import { streamText, stepCountIs } from "ai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { google } from "@ai-sdk/google";
import { createLingTools, LING_TOOLS_ENABLED } from "@/lib/ling/tools";
import { recordGroqHeaders, recordGeminiStatus } from "@/lib/ling/quota";

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL!,
  token: process.env.UPSTASH_REDIS_REST_TOKEN!,
  signal: () => AbortSignal.timeout(2500), // 硬超时，理由同 middleware
});

// Groq 是 OpenAI 兼容端点；用 AI SDK 的 openai-compatible provider 接入流式与（Phase 4 的）工具调用。
const groq = createOpenAICompatible({
  name: "groq",
  baseURL: "https://api.groq.com/openai/v1",
  apiKey: process.env.GROQ_API_KEY,
});

export async function POST(req: Request) {
  try {
    const headersList = await headers();
    const ip = headersList.get("x-forwarded-for") ?? "127.0.0.1";
    // 站长模式（2026-11-19 站长要求）：站长开着站长模式测试时，跳过本站自设的两层
    // 软上限（每日新会话数/单会话消息数），只受 Groq 官方限流（TPM/TPD）约束——
    // 这样普通访客把本站软上限用满后，站长仍能在正式站自测。与 lib/owner.ts 的
    // 既有定位一致：这是本机便利开关、不是安全边界；Groq 的硬限流对所有人仍然生效。
    const isOwner = headersList.get("x-muse-owner") === "1";

    // 接收前端传来的完整聊天记录、唯一会话 ID 和当前语言（locale 可缺省）；
    // page 是访客当前页面描述（页面感知二期），只用于本次提示词，不落库。
    // 入参校验（2026-11-18）：坏请求回 400，不再让缺字段的请求掉进 500。
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return new NextResponse("bad_request", { status: 400 });
    }
    const { messages, chatId, locale, page, provider, saveCode, saveRestore, saveHas } = (body ?? {}) as {
      messages?: unknown;
      chatId?: string;
      locale?: string;
      page?: unknown;
      provider?: string;
      saveCode?: unknown;
      saveRestore?: unknown;
      saveHas?: unknown;
    };
    if (!Array.isArray(messages) || messages.length === 0) {
      return new NextResponse("bad_request", { status: 400 });
    }

    // 1. 检查配额（两层）
    const today = new Date().toISOString().split('T')[0];

    // 层1：全局配额 —— 当天 chat_logs 新建行数超过 50 时关闭所有人的入口
    const globalQuotaKey = `chat_new_sessions:${today}`;
    // 层2：session 配额 —— 单个 session 累计消息超过 5000 条时关闭该用户入口
    const sessionQuotaKey = `chat_session_msgs:${chatId}`;
    // 容错：Redis 不可用时按「配额未用」降级放行并告警，不让缓存故障关掉聊天入口。
    let globalQuota = 0;
    let sessionMsgCount = 0;
    try {
      globalQuota = await redis.get<number>(globalQuotaKey) ?? 0;
      sessionMsgCount = await redis.get<number>(sessionQuotaKey) ?? 0;
    } catch (err) {
      await reportInfraFailure('chat/redis-quota', err);
    }
    if (!isOwner && globalQuota >= 50) {
      return new NextResponse("daily_quota_full", { status: 403 });
    }
    if (!isOwner && sessionMsgCount >= 5000) {
      return new NextResponse("session_quota_full", { status: 403 });
    }

    // 2. 组装系统提示词：人设/风格/导航/边界在 lib/ling/prompt.ts，
    // 事实由 lib/ling/knowledge.ts 在请求时从 messages/lab-data/travel-data 拼装（单一真相）。
    const lastUserContent = [...messages].reverse().find((m: { role: string }) => m.role === "user")?.content ?? "";
    const { locale: resolvedLocale, prompt: systemContent } = buildSystemPrompt(locale, lastUserContent);
    // 页面感知：把「访客当前页面」追加到系统提示词末尾（校验在 buildPageContext 内）
    const pageContext = buildPageContext(resolvedLocale, page);
    // 存档码入口：前端只在命中存档意图的那一轮带 saveCode、本地恢复完成后
    // 带 saveRestore、表示「我有存档码」的那一轮带 saveHas（校验在
    // buildSaveContext 内）；服务端不经手存档的应用动作。
    const saveContext = buildSaveContext(resolvedLocale, { saveCode, saveRestore, saveHas });
    const finalSystemContent = [systemContent, pageContext, saveContext]
      .filter(Boolean)
      .join("\n\n");
    console.log(`[ling] version=${LING_PROMPT_VERSION} locale=${resolvedLocale} chat=${String(chatId).slice(0, 8)} page=${pageContext ? (page as { kind?: string })?.kind ?? "?" : "none"}`);

    // 3. 流式呼叫大模型：只发最近 20 条历史；剥离 timestamp 等非标准字段。
    // text 只含正文（reasoning 是独立 part，不会进入 text），存库与计数在 onFinish 里做。
    const messagesForLLM = messages
      .slice(-20)
      .map(({ role, content }: { role: string; content: string; timestamp?: string }) => ({
        role: role as "user" | "assistant" | "system",
        content,
      }));

    // 访客点停止/断开连接时 req.signal 会 abort：标记后 onFinish 不落库半条回复。
    let clientAborted = false;
    req.signal?.addEventListener("abort", () => {
      clientAborted = true;
    });

    // 双保险选模型（2026-11-19 站长拍板）：默认 Groq 的 gpt-oss-120b 为主力
    // （llama-3.3-70b-versatile 已于 2026-08-16 被 Groq 退役，官方替代为 gpt-oss-120b）；
    // 前端在 Groq 额度耗尽/持续限流时带 provider:"gemini" 重发，改走 Gemini
    // Flash-Lite 兜底（免费档每分钟词元 25 万、无每日词元总帽，专治 Groq 的
    // 8K TPM / 200K TPD）。模型 ID 可用环境变量 GEMINI_MODEL 覆盖（Google 换代频繁）。
    if (provider === "gemini" && !process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
      return new NextResponse("fallback_unavailable", { status: 503 });
    }
    const result = streamText({
      model:
        provider === "gemini"
          ? google(process.env.GEMINI_MODEL || "gemini-3.5-flash-lite")
          : groq("openai/gpt-oss-120b"),
      system: finalSystemContent,
      messages: messagesForLLM,
      // 快速失败（v2.6 极速版）：关掉框架内重试——429/503 的内部重试每次都等
      // 退避，是「失败也要 8 秒」的主因；重试编排交给前端（Groq→Gemini 接力），
      // 服务端一次调用要么出结果要么立刻报错离场。
      maxRetries: 0,
      // Phase 4 工具调用：步数上限 3 步防死循环；工具失败降级为纯文本回答。
      // LING_TOOLS_ENABLED=false 时不传 tools，即退回 Phase 3 行为（配置级止血）。
      ...(LING_TOOLS_ENABLED
        ? { tools: createLingTools(resolvedLocale), stopWhen: stepCountIs(3) }
        : {}),
      // 多步工具调用的第二步起，assistant 历史里会带 reasoning part，
      // openai-compatible provider 会把它序列化为 reasoning_content 发给 Groq，
      // 而 gpt-oss 拒绝请求历史中的 reasoning_content（2026-11-13 线上实测报错
      // "'messages.2' : property 'reasoning_content' is unsupported"，导致工具后无正文）。
      // 因此每步发送前剥掉 assistant 消息的 reasoning part（工具调用与正文不受影响）。
      prepareStep: ({ messages }) => ({
        messages: messages.map((m) => {
          if (m.role !== "assistant" || typeof m.content === "string") return m;
          const filtered = m.content.filter(
            (part) => (part as { type: string }).type !== "reasoning",
          );
          return filtered.length > 0 ? { ...m, content: filtered } : m;
        }) as typeof messages,
      }),
      temperature: 0.5,
      maxOutputTokens: 800,
      abortSignal: req.signal,
      providerOptions: {
        groq: { reasoningEffort: "low" },
      },
      onFinish: async ({ text, finishReason }) => {
        // 被前端中断（abort）时不落库、不计数：半条回复只留在访客本地。
        if (!text || clientAborted || finishReason === "error") return;
        try {
          const now = new Date().toISOString();
          const lastUserMsg = messages[messages.length - 1];
          if (lastUserMsg && !lastUserMsg.timestamp) {
            lastUserMsg.timestamp = now;
          }
          const aiMessageWithTs = { role: "assistant", content: text, timestamp: now };
          const fullHistory = [...messages, aiMessageWithTs];

          // 4. Upsert 逻辑：有则更新（覆盖），无则插入（形状与旧版一致，Lambda 按此读）
          const { error: dbError } = await supabaseAdmin
            .from('chat_logs')
            .upsert({
              id: chatId,
              ip: ip,
              messages: fullHistory,
              updated_at: new Date().toISOString(),
            }, {
              onConflict: 'id'
            });

          if (dbError) {
            console.error("❌ 更新聊天快照失败:", dbError);
          } else {
            console.log(`✅ 会话 ${chatId?.slice(0, 8)}... 已成功更新数据库快照!`);
          }

          // 5. 更新配额计数（容错：计数失败只告警，不能影响已完成的回复）
          // 站长模式的测试流量不计入访客配额，免得站长自测吃掉访客的每日新会话数。
          try {
            if (!isOwner) {
              await redis.incr(sessionQuotaKey);
              if (sessionMsgCount === 0) {
                await redis.incr(globalQuotaKey);
                await redis.expire(globalQuotaKey, 60 * 60 * 24);
              }
            }
          } catch (err) {
            await reportInfraFailure('chat/redis-counter', err);
          }
        } catch (err) {
          console.error("❌ onFinish 落库失败:", err);
        }
      },
      onError: ({ error }) => {
        console.error("❌ LLM 流式调用报错:", error);
      },
    });

    // 额度快照（管理员监控页的实时剩余额度）：供应商一响应就把限流头/状态抄进
    // Redis。旁路记账，失败不影响聊天；流内报错走下面 onError 的同路记账。
    void Promise.resolve(result.response).then(
      (r) => {
        if (provider === "gemini") void recordGeminiStatus(true, null, "chat");
        else void recordGroqHeaders(r.headers ?? {}, "chat");
      },
      () => {},
    );

    return result.toUIMessageStreamResponse({
      // 流内错误给前端可区分的标记（2026-11-19 站长要求）：每日额度耗尽回
      // "quota_exceeded"（前端直接显示额度文案、不重试），突发限流回 "rate_limited"
      // （前端先自动重试一次），其余回 "stream_error"（通用文案）。原始报错只进服务端日志。
      onError: (error) => {
        const e = error as { statusCode?: number; message?: string } | null;
        const msg = e?.message ?? String(error ?? "");
        let kind: string;
        // 每日词元额度（TPD）耗尽：重试也没用，前端直接显示额度文案。
        if (/tokens per day|tpd|per day/i.test(msg)) {
          kind = "quota_exceeded";
        } else if (e?.statusCode === 429 || e?.statusCode === 503 || /rate.?limit|too many requests|quota|resource_exhausted|high demand|unavailable/i.test(msg)) {
          // 其余限流（TPM/RPM 突发）：前端会先自动重试一次，两次都中才显示额度文案。
          // Gemini 的 503 高负载（high demand / UNAVAILABLE，2026-11-19 实测）也归
          // 此类：瞬时容量问题，前端对兜底通道再试一次即可，不当成额度耗尽。
          kind = "rate_limited";
        } else {
          kind = "stream_error";
        }
        // 同路记账到额度快照：Gemini 记成败，Groq 的 429 响应头也带剩余量。
        if (provider === "gemini") {
          void recordGeminiStatus(false, kind, "chat");
        } else {
          const hdrs = (error as { responseHeaders?: Record<string, string> } | null)?.responseHeaders;
          if (hdrs) void recordGroqHeaders(hdrs, "chat");
        }
        return kind;
      },
    });

  } catch (error) {
    console.error("❌ 聊天后端发生未知错误:", error);
    return new NextResponse("服务器内部错误", { status: 500 });
  }
}
