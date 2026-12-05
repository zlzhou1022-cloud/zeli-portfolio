"use client";

import { useState, useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { parsePage } from "@/lib/page-guide";
import { isOwnerMode } from "@/lib/owner";
import {
  applySaveCode,
  findSaveCodeInText,
  generateSaveCode,
  inspectSaveCode,
  looksLikeSaveCodeAsk,
  looksLikeSaveCodeHas,
} from "@/lib/save-code";

// Markdown 渲染器懒加载，只进聊天 chunk，不拖慢首屏（规格 §8）。
const ChatMarkdown = dynamic(() => import("./chat-markdown"), { ssr: false });

type Message = {
  role: string;
  content: string;
  timestamp?: string;
  navPath?: string;
  // 问码轮次标记：这一轮请求随附了访客本机的存档码（handleSend 的
  // attachCode），值就是附带的那份本地码原文。渲染这类助手回复时以它为
  // 唯一数据源生成复制块——模型对 1400+ 字符的逐字复述不可靠（生产实测
  // 出现过转写截断），正文里的码只能当「码出现在这里」的定位信号。
  saveCode?: string;
};

function formatTs(ts?: string): string {
  if (!ts) return "";
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const HH = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${mm}/${dd} ${HH}:${min}:${ss}`;
}

// 开场白时段（站长 2026-11-15）：按访客本地时间分五档，慕斯的问候随时间变。
function timeBandOf(d: Date): "morning" | "noon" | "afternoon" | "evening" | "night" {
  const h = d.getHours();
  if (h < 5) return "night";
  if (h < 11) return "morning";
  if (h < 14) return "noon";
  if (h < 18) return "afternoon";
  if (h < 23) return "evening";
  return "night";
}

function pickTimedGreeting(raw: unknown, fallback: string): string {
  const g = raw as Record<string, string[]> | undefined;
  const now = new Date();
  const arr = g?.[timeBandOf(now)];
  if (arr && arr.length > 0) {
    // 同一天内固定一句（开场白槽位会被反复本地化，不能每次打开都换），按日期轮换
    const dayIdx = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
    return arr[dayIdx % arr.length];
  }
  return fallback;
}

// 慕斯发出的存档码是一长串（约 2800 字符），原样渲染会糊满屏还没法复制。
// 渲染时把码从正文里摘出来收进 SaveCodeBlock 紧凑区块：正文照常显示，
// 码只露头尾预览，点按钮复制完整原文。消息的存储内容一字不动——这里
// 只做呈现层拆分。
// 两条路径，数据源不同：
// ① 普通轮次（splitSaveCode）：只收「真码」——候选必须通过 inspectSaveCode
//    全套校验才折叠，复制载荷就是正文里摘出的原文；模型写坏的码校验不过，
//    保持原文展示，不把坏码藏进按钮里。
// ② 问码轮次（splitAttachedSaveCode）：判定只看消息上的 saveCode 标记
//    （该轮请求附带了本机码），不猜文本。这类回复里模型给出的码只是定位
//    信号——1400+ 字符的逐字复述不可靠（生产实测：页面提取约 1114 字符
//    vs 存档区原文 1420 字符，转写截断后校验不过、折叠被守卫拒绝，访客
//    只能看到原始长串）。所以无论正文里的码完整、截断还是写坏，一律摘掉
//    换成复制块，载荷 = 附带的本地码原文（generateSaveCode 生成、天然
//    合法）；正文里根本没出现码时也在末尾补出复制块，保证访客拿得到码。
const SAVE_CODE_SPAN = /MS\d+-[A-Z2-7][A-Z2-7\s-]{6,}[A-Z2-7]/i;
// 问码轮次的定位信号可以更宽：截断的码可能只剩很短一截。
const SAVE_CODE_SPAN_LOOSE = /MS\d+-[A-Z2-7][A-Z2-7\s-]{2,}/i;

// 在正文里定位码段候选：优先认代码块围栏（慕斯按提示词规矩把码放进
// ``` 块，整块摘走不留空壳），其次认裸码。span 是要从正文摘掉的整段
// 原文，raw 是其中的码本体。
function findSaveCodeCandidates(
  content: string,
  pattern: RegExp,
): { span: string; raw: string }[] {
  const candidates: { span: string; raw: string }[] = [];
  const fence = content.match(/```[^\n`]*\n([\s\S]*?)```/);
  if (fence && fence.index !== undefined) {
    const inner = fence[1].match(pattern);
    if (inner) candidates.push({ span: fence[0], raw: inner[0] });
  }
  const bare = content.match(pattern);
  if (bare) candidates.push({ span: bare[0], raw: bare[0] });
  return candidates;
}

function removeSpan(content: string, span: string): string {
  const idx = content.indexOf(span);
  if (idx < 0) return content;
  return (content.slice(0, idx) + content.slice(idx + span.length))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitSaveCode(content: string): { text: string; code: string | null } {
  for (const c of findSaveCodeCandidates(content, SAVE_CODE_SPAN)) {
    const code = c.raw.trim();
    if (!inspectSaveCode(code).ok) continue;
    return { text: removeSpan(content, c.span), code };
  }
  return { text: content, code: null };
}

function splitAttachedSaveCode(
  content: string,
  localCode: string,
): { text: string; code: string } {
  const [hit] = findSaveCodeCandidates(content, SAVE_CODE_SPAN_LOOSE);
  return { text: hit ? removeSpan(content, hit.span) : content, code: localCode };
}

function SaveCodeBlock({ code }: { code: string }) {
  const t = useTranslations("ChatBot");
  const [copied, setCopied] = useState(false);
  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* 剪贴板不可用时静默失败 */
    }
  };
  const preview =
    code.length > 44 ? `${code.slice(0, 30)}…${code.slice(-10)}` : code;
  return (
    <div className="mt-3 border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-3">
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <span className="text-[11px] tracking-wider uppercase font-medium text-stone-700 dark:text-stone-200">
          {t("saveCodeBlockLabel")}
        </span>
        <span className="text-[10px] text-stone-400 font-light">
          {t("saveCodeChars", { count: code.length })}
        </span>
      </div>
      <p className="font-mono text-[11px] text-stone-500 dark:text-stone-400 truncate mb-3">
        {preview}
      </p>
      <button
        onClick={handleCopyCode}
        className="w-full bg-stone-900 dark:bg-stone-100 text-stone-50 dark:text-stone-900 px-3 py-2 text-xs tracking-wider uppercase font-medium cursor-pointer hover:bg-stone-800 dark:hover:bg-stone-200 transition-colors"
      >
        {copied ? t("copied") : t("saveCodeCopyButton")}
      </button>
    </div>
  );
}

export function ChatBot({ isQuotaFull }: { isQuotaFull: boolean }) {
  const locale = useLocale();
  const t = useTranslations("ChatBot");
  const greetingText = pickTimedGreeting(t.raw("greetings"), t("greeting"));
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  // 等待阶段文案（v2.6）：记录正在跑的工具名与已等待秒数，气泡里分阶段说话。
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [waitSecs, setWaitSecs] = useState(0);
  useEffect(() => {
    if (!isLoading) {
      setWaitSecs(0);
      return;
    }
    const iv = setInterval(() => setWaitSecs((s) => s + 1), 1000);
    return () => clearInterval(iv);
  }, [isLoading]);
  const thinkingLabel = activeTool
    ? t(activeTool === "search_photos" ? "thinkingPhotos" : "thinkingLookup")
    : waitSecs >= 12
      ? t("thinkingLong")
      : t("thinking");
  const [sessionBlocked, setSessionBlocked] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  // 存档码贴码恢复：校验通过后挂起确认卡（卡里只有一句覆盖提示、无摘要
  // 明细），访客点确认才真正应用、点取消则什么都不动（见 handleSend）。
  const [pendingRestore, setPendingRestore] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const suggestions = (t.raw("suggestions") as string[]) ?? [];
  const hasUserMsg = messages.some((m) => m.role === "user");
  // 建议 chip 的可见性：普通问句只是空会话的开场引导，聊过就收起；但
  // 「我有存档码」是功能入口不是开场白——历史存 localStorage 跨会话保留，
  // 只按 hasUserMsg 判定会让回头访客（恰恰是最可能揣着码来恢复的人）
  // 永远看不到它（2026-12-05 生产实测：底部建议区为空）。故该 chip 常驻：
  // 会话开始后只留它一条，其余 chip 维持原口径。
  const saveChip = suggestions.find((s) => looksLikeSaveCodeHas(s));
  const visibleSuggestions = !hasUserMsg
    ? suggestions
    : saveChip
      ? [saveChip]
      : [];

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const makeGreeting = (): Message => ({
    role: "assistant",
    content: greetingText,
    timestamp: new Date().toISOString(),
  });

  // 清空会话：清 localStorage 并生成新 chatId（开始真正的新会话）。
  const handleClear = () => {
    abortRef.current?.abort();
    const newId = crypto.randomUUID();
    localStorage.removeItem("chat_history");
    localStorage.setItem("chat_session_id", newId);
    setChatId(newId);
    setMessages([makeGreeting()]);
    setSessionBlocked(false);
    setInput("");
    setIsLoading(false);
  };

  const handleCopy = async (idx: number, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx((cur) => (cur === idx ? null : cur)), 1500);
    } catch {
      /* 剪贴板不可用时静默失败 */
    }
  };

  // 开场白本地化：历史第一条 assistant 消息必是开场白（其余 assistant 消息都跟在用户消息后）。
  // localStorage 的历史跨语言共用，若不处理，访客在中文站留下的开场白会被带到日/英站
  // （旧版三语堆叠开场白同理）。加载与语言切换时都把开场白槽位换成当前语言版本；
  // 真实问答历史不改动。
  const localizeGreeting = (list: Message[]): Message[] => {
    if (list.length === 0 || list[0].role !== "assistant" || list[0].content === greetingText) {
      return list;
    }
    const copy = [...list];
    copy[0] = { ...copy[0], content: greetingText };
    return copy;
  };

  // 语言切换时同步开场白语言（本站语言切换是整页刷新，初始化已处理；
  // 这里再兜一层无刷新的语言变化。写法与初始化一致，用 setTimeout 异步执行）。
  useEffect(() => {
    const id = setTimeout(() => {
      setMessages((prev) => localizeGreeting(prev));
    }, 0);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [greetingText]);

  // 1. 初始化聊天与持久化
  useEffect(() => {
    const saved = localStorage.getItem("chat_history");
    const savedId = localStorage.getItem("chat_session_id");

    const timer = setTimeout(() => {
      if (saved && savedId) {
        try {
          setMessages(localizeGreeting(JSON.parse(saved)));
        } catch {
          setMessages([makeGreeting()]);
        }
        setChatId(savedId);
      } else {
        const newId = crypto.randomUUID();
        setMessages([makeGreeting()]);
        setChatId(newId);
        localStorage.setItem("chat_session_id", newId);
      }
    }, 0);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. 自动滚动到底部 + 持久化
  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth" });
    if (messages.length > 0) {
      localStorage.setItem("chat_history", JSON.stringify(messages));
    }
  }, [messages]);

  // 吉祥物气泡里的「和我聊聊」通过自定义事件打开聊天窗
  useEffect(() => {
    const open = () => setIsOpen(true);
    window.addEventListener("ling:open-chat", open);
    return () => window.removeEventListener("ling:open-chat", open);
  }, []);

  // 聊天窗打开时通知吉祥物回来（被 × 藏起后，点 Chat 即可复活）
  useEffect(() => {
    if (isOpen) window.dispatchEvent(new CustomEvent("ling:chat-opened"));
  }, [isOpen]);

  if (isQuotaFull) return null;

  // 本地提示（不发服务端、不耗额度）：存档码校验失败时直接在这里说清原因。
  const pushLocalNotice = (content: string) => {
    setMessages((prev) => [
      ...prev,
      { role: "assistant", content, timestamp: new Date().toISOString() },
    ]);
  };

  const saveErrorText = (reason: string, version?: number | null): string => {
    if (reason === "bad_version") return t("saveCodeBadVersion", { version: version ?? "?" });
    if (reason === "bad_checksum") return t("saveCodeBadChecksum");
    return t("saveCodeInvalid");
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || isLoading) return;

    // 存档码入口（2026-12-05 定版）：只在这一轮做本地检测——
    // ① 消息里贴了码：先本地校验，通过则弹确认卡挂起发送（确认框只写一句
    //    覆盖提示，不列存档摘要——Zhou 2026-12-05 口径：确认保留、摘要
    //    删除；确认后本地应用并回一句已恢复，取消则不动）；不过则本地提示
    //    原因。两种情况都不发服务端、不耗额度。
    // ② 消息在表示「我有存档码」：不带当前码（带了他会把本机码当成访客的码
    //    发回去），只带 saveHas 标记，让慕斯开口请他把码粘贴过来；他下一轮
    //    贴码时由 ① 接住。必须先于 ③ 查——「有码」的话同样命中问码的宽口径。
    // ③ 消息在问存档码：把当前码随请求带上（仅本轮），慕斯只能逐字复述。
    let attachCode: string | null = null;
    let attachHasCode = false;
    const found = findSaveCodeInText(text);
    if (found) {
      const insp = inspectSaveCode(found);
      if (!insp.ok) {
        pushLocalNotice(saveErrorText(insp.reason, insp.version));
        setInput("");
        if (textareaRef.current) textareaRef.current.style.height = "auto";
        return;
      }
      setPendingRestore(found);
      setInput("");
      if (textareaRef.current) textareaRef.current.style.height = "auto";
      return;
    }
    if (looksLikeSaveCodeHas(text)) {
      attachHasCode = true;
    } else if (looksLikeSaveCodeAsk(text)) {
      try {
        attachCode = generateSaveCode();
      } catch {
        attachCode = null;
      }
    }

    const now = new Date().toISOString();
    const userMsg: Message = { role: "user", content: text, timestamp: now };
    const newMessages = [...messages, userMsg];

    setMessages(newMessages);
    setInput("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    setIsLoading(true);
    setActiveTool(null);

    // 单次尝试：只做请求与流式读取，返回结果分类；失败重试与最终文案由外层统一处理
    // （2026-11-19）。背景：Groq 免费档会间歇性限流/抖动，今早出现过问一句先挂
    // 几分钟才报「连接失败」——一次瞬时失败不该直接判死刑。
    const attempt = async (provider: "groq" | "gemini"): Promise<"ok" | "quota" | "busy" | "session" | "fail" | "aborted"> => {
      const controller = new AbortController();
      abortRef.current = controller;
      // 无活动看门狗：流 45 秒没有任何数据就中止本次尝试，避免无限挂起。
      // 用户手动停止走同一个 controller，用 watchdogFired 与之区分。
      let watchdogFired = false;
      let lastActivity = Date.now();
      const watchdog = setInterval(() => {
        if (Date.now() - lastActivity > 45000) {
          watchdogFired = true;
          controller.abort();
        }
      }, 5000);
      try {
        // 页面感知二期：带上访客当前页面（解析与桌宠共用 lib/page-guide），
        // 服务端据此让慕斯知道「这张照片/这一页」指什么；other 页不发送。
        const pageInfo = parsePage(window.location.pathname, window.location.search);
        const res = await fetch("/api/chat", {
          method: "POST",
          // 站长模式开启时带上标记：服务端据此跳过本站自设软上限（见 route.ts），
          // 站长在正式站自测不受访客配额影响；Groq 官方限流仍照常生效。
          headers: { "Content-Type": "application/json", ...(isOwnerMode() ? { "x-muse-owner": "1" } : {}) },
          body: JSON.stringify({
            messages: newMessages.map(({ role, content, timestamp }) => ({ role, content, timestamp })),
            chatId: chatId,
            locale: locale,
            page: pageInfo.kind === "other" ? undefined : pageInfo,
            provider: provider,
            // 存档码：仅命中意图的这一轮携带——问码的那一轮带当前码
            // （attachCode），表示「我有存档码」的那一轮只带标记（saveHas）；
            // 贴码恢复全程在本地完成（见上方 ①），不走这一轮请求。
            ...(attachCode ? { saveCode: attachCode } : {}),
            ...(attachHasCode ? { saveHas: true } : {}),
          }),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          const errorText = res.body ? await res.text() : "Connection failed";
          if (errorText === "session_quota_full") return "session";
          // 站点自设的每日新会话上限：与上游额度一样，都归「额度用完」。
          if (errorText === "daily_quota_full") return "quota";
          // 不把服务端原始报错（如限流英文详情）原样展示给访客，只回分类。
          return "fail";
        }

        // 流式读取（AI SDK UI message stream）：逐行解析 data: JSON，
        // 累积 text-delta；tool-output-available 里的 navigate_to 结果渲染为跳转卡片（PR-D）。
        // 问码轮次把附带的本地码标记在助手消息上：渲染时以它为复制块的
        // 唯一数据源（见 splitAttachedSaveCode），不信模型转写。
        const aiMsg: Message = {
          role: "assistant",
          content: "",
          timestamp: new Date().toISOString(),
          ...(attachCode ? { saveCode: attachCode } : {}),
        };
        setMessages([...newMessages, aiMsg]);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let acc = "";
        let navPath = "";
        let streamError = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          lastActivity = Date.now();
          buffer += decoder.decode(value, { stream: true });
          const lines2 = buffer.split("\n");
          buffer = lines2.pop() ?? "";
          for (const line of lines2) {
            const tline = line.trim();
            if (!tline.startsWith("data:")) continue;
            const payload = tline.slice(5).trim();
            if (!payload || payload === "[DONE]") continue;
            try {
              const obj = JSON.parse(payload);
              if (obj.type === "text-delta" && typeof obj.delta === "string") {
                acc += obj.delta;
                if (obj.delta) setActiveTool(null);
              } else if (obj.type === "tool-input-available" && typeof obj.toolName === "string") {
                setActiveTool(obj.toolName);
              } else if (obj.type === "tool-output-available" && obj.output && typeof obj.output === "object") {
                const out = obj.output as { path?: string };
                if (typeof out.path === "string" && out.path.startsWith("/")) {
                  navPath = out.path;
                }
              } else if (obj.type === "error") {
                streamError = String(obj.errorText ?? "stream error");
                continue;
              } else {
                continue;
              }
              const snapshot = acc;
              const snapshotNav = navPath;
              setMessages((prev) => {
                const copy = [...prev];
                copy[copy.length - 1] = { ...aiMsg, content: snapshot, navPath: snapshotNav || undefined };
                return copy;
              });
            } catch {
              /* 忽略无法解析的行 */
            }
          }
        }
        if (streamError && !acc) {
          // 流内错误（如 Groq 限流）不外露原始报错：每日额度标记单独归类（不重试），
          // 突发限流归 busy（重试一次），其余算失败。
          if (streamError === "quota_exceeded") return "quota";
          if (streamError === "rate_limited") return "busy";
          return "fail";
        }
        return "ok";
      } catch (err) {
        if ((err as Error)?.name === "AbortError" && !watchdogFired) return "aborted";
        return "fail";
      } finally {
        clearInterval(watchdog);
        abortRef.current = null;
      }
    };

    try {
      let outcome = await attempt("groq");
      if (outcome === "fail") {
        // v2.6 提速：只有网络/未知故障才重试 Groq（抖动可能自愈）；限流（busy）
        // 两秒内不会恢复、每日额度（quota）更不会——直接切兜底，不再白等一轮。
        await new Promise((r) => setTimeout(r, 2000));
        outcome = await attempt("groq");
      }
      if (outcome === "quota" || outcome === "busy" || outcome === "fail") {
        // Groq 顶不住（额度耗尽/持续限流/故障）→ 切 Gemini 兜底
        // （2026-11-19 站长拍板：Groq 主力 + Gemini Flash-Lite 兜底的双保险）。
        let g = await attempt("gemini");
        if (g === "fail" || g === "busy") {
          // Gemini 的瞬时故障（503 高负载等）也给一次机会，间隔 2 秒。
          await new Promise((r) => setTimeout(r, 2000));
          g = await attempt("gemini");
        }
        if (g === "ok" || g === "aborted" || g === "session") {
          outcome = g;
        } else if (g === "quota" || g === "busy") {
          outcome = "quota"; // 两家都被限流：最终显示额度文案
        }
        // g === "fail"：保留 Groq 侧的原分类（quota 优先于 fail 显示）
      }
      // 问码轮次即使模型侧失败，兜底文案也带上 saveCode 标记：渲染时正文
      // 里没有码段，复制块会补在末尾——访客问码时不该因为上游抖动拿不到码。
      const turnSave = attachCode ? { saveCode: attachCode } : {};
      if (outcome === "session") {
        setSessionBlocked(true);
        const errMsg: Message = { role: "assistant", content: t("sessionFull"), timestamp: new Date().toISOString(), ...turnSave };
        setMessages([...newMessages, errMsg]);
      } else if (outcome === "quota" || outcome === "busy") {
        const errMsg: Message = { role: "assistant", content: t("quotaError"), timestamp: new Date().toISOString(), ...turnSave };
        setMessages([...newMessages, errMsg]);
      } else if (outcome === "fail") {
        const errMsg: Message = { role: "assistant", content: t("connectionError"), timestamp: new Date().toISOString() };
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          if (last && last.role === "assistant" && last.content === "") {
            // 空回复被兜底文案整体替换：标记随文案走，复制块不丢。
            return [...newMessages, { ...errMsg, ...turnSave }];
          }
          // 已有部分流式内容时它自带复制块，兜底文案不再重复挂。
          return [...prev, errMsg];
        });
      }
      // "ok"：内容已在流式过程中写入；"aborted"：访客点了停止，保留已生成部分。
    } finally {
      setIsLoading(false);
      setActiveTool(null);
    }
  };

  // 确认恢复：本地应用存档（纯客户端，服务端不经手），成功后本地回一句
  // 已恢复即可——不带状态摘要、不再发服务端（Zhou 2026-12-05 口径）。
  const handleConfirmRestore = () => {
    if (!pendingRestore || isLoading) return;
    const r = applySaveCode(pendingRestore);
    setPendingRestore(null);
    if (!r.ok) {
      pushLocalNotice(saveErrorText(r.reason, r.version));
      return;
    }
    pushLocalNotice(t("saveRestored"));
  };

  // 取消恢复：什么都不动（不应用、不发送原消息）。
  const handleCancelRestore = () => {
    if (!pendingRestore || isLoading) return;
    setPendingRestore(null);
  };

  return (
    <div className="fixed bottom-8 right-8 z-50 flex flex-col items-end">
      {isOpen && (
        <div className="mb-4 w-[min(24rem,calc(100vw-2rem))] h-[min(500px,calc(100dvh-8rem))] bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 flex flex-col overflow-hidden animate-in slide-in-from-bottom-4 shadow-2xl">
          <div className="p-5 border-b border-stone-200 dark:border-stone-800 flex justify-between items-center">
            <div>
              <span className="text-sm font-serif text-stone-900 dark:text-stone-100">{t("title")}</span>
              <p className="text-xs text-stone-500 mt-0.5 font-light">Powered by Groq</p>
            </div>
            <div className="flex items-center gap-3">
              <button onClick={handleClear} className="text-[11px] tracking-wider uppercase text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 transition-colors cursor-pointer">
                {t("clear")}
              </button>
              <button onClick={() => setIsOpen(false)} className="text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 transition-colors text-lg leading-none cursor-pointer">×</button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-6">
            {messages.map((m, i) => {
              const isUser = m.role === "user";
              const ts = formatTs(m.timestamp);
              // 存档码折叠：流式生成中不拆（码还没到齐、校验也不会过），
              // 落定后把码摘进一键复制区块，正文只留其余文字。问码轮次
              // （m.saveCode 有值）走本地码数据源，普通轮次走校验守卫。
              const split =
                !isUser && m.content && !(isLoading && i === messages.length - 1)
                  ? m.saveCode
                    ? splitAttachedSaveCode(m.content, m.saveCode)
                    : splitSaveCode(m.content)
                  : null;
              const bodyText = split ? split.text : m.content;
              // 消息级「复制」：问码轮次复制正文+本地码，而不是模型转写
              // （转写可能截断/写坏，复制走会过不了校验）。
              const copyText =
                m.saveCode && split
                  ? split.text
                    ? `${split.text}\n\n${m.saveCode}`
                    : m.saveCode
                  : m.content;
              return (
                <div key={i} className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
                  {ts && (
                    <span className="text-[9px] tracking-wider uppercase text-stone-400 mb-2 px-1">{ts}</span>
                  )}
                  <div className={`max-w-[85%] p-4 text-sm leading-relaxed font-light ${
                    isUser
                      ? "bg-stone-900 dark:bg-stone-100 text-stone-50 dark:text-stone-900 border border-stone-900 dark:border-stone-100 whitespace-pre-wrap"
                      : "bg-stone-50 dark:bg-stone-900 text-stone-900 dark:text-stone-100 border border-stone-200 dark:border-stone-800"
                  }`}>
                    {isUser ? (
                      m.content
                    ) : m.content ? (
                      <>
                        {bodyText && <ChatMarkdown content={bodyText} />}
                        {split?.code && <SaveCodeBlock code={split.code} />}
                      </>
                    ) : isLoading && i === messages.length - 1 ? (
                      // 等待态（2026-11-19 站长要求）：流已开始但正文未到（模型思考/查工具）
                      // 时气泡不再是空盒子，显示「慕斯正在思考中」+ 跳动圆点。
                      <span className="inline-flex items-center gap-2 text-stone-400 italic">
                        {thinkingLabel}
                        <span className="inline-flex gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce" />
                          <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce" style={{ animationDelay: "150ms" }} />
                          <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce" style={{ animationDelay: "300ms" }} />
                        </span>
                      </span>
                    ) : (
                      ""
                    )}
                    {m.navPath && (
                      <a
                        href={m.navPath}
                        className="mt-3 flex items-center justify-between gap-2 border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-3 py-2 text-xs tracking-wider uppercase font-medium hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                      >
                        <span>{t("openPage")}</span>
                        <span aria-hidden>→</span>
                      </a>
                    )}
                  </div>
                  {m.content && (
                    <button
                      onClick={() => handleCopy(i, copyText)}
                      className="mt-1.5 px-1 text-[10px] tracking-wider uppercase text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 transition-colors cursor-pointer"
                    >
                      {copiedIdx === i ? t("copied") : t("copy")}
                    </button>
                  )}
                </div>
              );
            })}
            {isLoading && messages[messages.length - 1]?.role !== "assistant" && <div className="text-xs text-stone-400 animate-pulse font-light italic">{thinkingLabel}</div>}
            <div ref={scrollRef} />
          </div>

          {pendingRestore && (
            <div className="mx-4 mb-2 border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-4">
              <p className="text-sm text-stone-900 dark:text-stone-100 font-light leading-relaxed mb-3">
                {t("saveRestoreOverwrite")}
              </p>
              <div className="flex gap-2">
                <button
                  onClick={handleConfirmRestore}
                  className="bg-stone-900 dark:bg-stone-100 text-stone-50 dark:text-stone-900 px-3 py-1.5 text-[11px] tracking-wider uppercase font-medium cursor-pointer hover:bg-stone-800 dark:hover:bg-stone-200 transition-colors"
                >
                  {t("saveRestoreConfirm")}
                </button>
                <button
                  onClick={handleCancelRestore}
                  className="border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-200 px-3 py-1.5 text-[11px] tracking-wider uppercase font-medium cursor-pointer hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                >
                  {t("saveRestoreCancel")}
                </button>
              </div>
            </div>
          )}

          {!isLoading && !pendingRestore && !sessionBlocked && visibleSuggestions.length > 0 && (
            <div className="px-4 pb-2 flex flex-wrap gap-2">
              {visibleSuggestions.map((s) => (
                <button
                  key={s}
                  onClick={() => handleSend(s)}
                  className="text-xs border border-stone-300 dark:border-stone-700 px-3 py-1.5 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer font-light"
                >
                  {s}
                </button>
              ))}
            </div>
          )}

          <p className="px-4 pb-2 text-[10px] text-stone-400 font-light">{t("disclaimer")}</p>

          <div className="p-4 border-t border-stone-200 dark:border-stone-800 flex gap-3 items-end">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                e.target.style.height = "auto";
                e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              rows={1}
              placeholder={sessionBlocked ? t("sessionFull") : t("placeholder")}
              disabled={sessionBlocked}
              className="flex-1 resize-none bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 px-4 py-2.5 text-base outline-none focus:border-stone-400 dark:focus:border-stone-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed font-light max-h-[120px] overflow-y-auto"
            />
            {isLoading ? (
              <button
                onClick={handleStop}
                className="bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-stone-100 border border-stone-300 dark:border-stone-700 px-4 py-2.5 text-xs tracking-wider uppercase font-medium cursor-pointer hover:bg-stone-200 dark:hover:bg-stone-700 transition-colors shrink-0"
              >
                {t("stop")}
              </button>
            ) : (
              <button
                onClick={() => handleSend()}
                disabled={sessionBlocked}
                className="bg-stone-900 dark:bg-stone-100 text-stone-50 dark:text-stone-900 px-4 py-2.5 text-xs tracking-wider uppercase font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed hover:bg-stone-800 dark:hover:bg-stone-200 transition-colors shrink-0"
              >
                {t("send")}
              </button>
            )}
          </div>
        </div>
      )}

      {/* 聊天入口已移到慕斯气泡（站长 2026-11-14：原 CHAT 按钮改为她的召唤
          按钮）。仅当桌宠被开关整体禁用时保留老按钮兜底，否则聊天无入口。 */}
      {process.env.NEXT_PUBLIC_LING_MASCOT_ENABLED === "0" && (
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="w-16 h-16 bg-stone-900 dark:bg-stone-100 text-stone-50 dark:text-stone-900 border border-stone-900 dark:border-stone-100 flex items-center justify-center text-xs tracking-wider uppercase font-medium hover:bg-stone-800 dark:hover:bg-stone-200 transition-all cursor-pointer shadow-lg"
        >
          {isOpen ? "×" : "Chat"}
        </button>
      )}
    </div>
  );
}
