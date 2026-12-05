import type { LingLocale } from "./knowledge";

// 存档码对话入口（2026-12-05 站长追加裁定）：存档状态在访客浏览器本地，
// 聊天前端只在命中存档意图的那一轮把当前码随请求带上（saveCode），或在
// 访客贴码并在本地确认恢复后把恢复摘要带上（saveRestore），或在访客表示
// 「我有存档码」的那一轮带一个标记（saveHas，让慕斯开口请他粘贴）。
// 本文件把这几样拼成一小段上下文追加到系统提示词末尾（不进 messages、不落库）。
// 输入来自前端请求体，按不可信输入校验：saveCode 必须长得像存档码
// （MS1- 前缀 + base32 字符集 + 长度上限），saveRestore 只收一行短事实串
// （去控制字符、截断）；不合格一律丢弃，等同没有存档上下文。
// 服务端不经手存档内容的应用动作——恢复永远是访客浏览器本地执行的。

const SAVE_CODE_PATTERN = /^MS1-[A-Z2-7][A-Z2-7-]{7,}$/;
const SAVE_CODE_MAX = 24000;
const RESTORE_MAX = 600;

const TEXT: Record<
  LingLocale,
  {
    codeHeading: string;
    codeRule: string;
    restoreHeading: string;
    restoreRule: (summary: string) => string;
    hasHeading: string;
    hasRule: string;
  }
> = {
  cn: {
    codeHeading: "## 访客的存档码（本轮由访客浏览器随消息附上）",
    codeRule:
      "规则：访客问存档码时，把上面这一串逐字原样发给他——放进代码块方便复制，一个字符都不能改、不能漏、不能改大小写或增删连字符。这是他本人的存档，只能来自这一串；上下文里没有给出存档码时，绝不凭空编造任何一串码。",
    restoreHeading: "## 存档恢复（已在访客浏览器本地完成）",
    restoreRule: (summary) =>
      `访客刚刚把存档码贴进对话、并在本地点了确认，存档已经恢复到他的浏览器里。恢复后的状态摘要：${summary}。请向访客确认恢复成功，并用自然的话报告摘要里的关键内容（星星数、家具与等级、当前服装、集章数、花园收获、亲密度经验）。恢复是访客在本地确认后由页面执行的，不要说成是你亲手恢复的。`,
    hasHeading: "## 访客表示自己有存档码（本轮由访客浏览器标记）",
    hasRule:
      "访客说他手里有一串存档码，想用它恢复进度。请只回一句简短的话，请他把存档码直接粘贴发到对话里（例如：好呀，把存档码粘贴发给我吧）。不要追问其他问题，不要向他索要任何别的信息，也不要发送或编造任何一串码——他贴过来后，页面会在本地校验并弹出确认卡，恢复由他点确认后在本地完成。",
  },
  jp: {
    codeHeading: "## 訪問者のセーブコード（このターンだけブラウザから添付）",
    codeRule:
      "ルール：訪問者がセーブコードを聞いたら、上の一串を一字一句そのまま送ってください——コードブロックに入れてコピーしやすくし、1 文字も変えたり、落としたり、大文字小文字を変えたり、ハイフンを増減したりしてはいけません。これは本人のセーブデータであり、この一串からしか得られません。コンテキストにセーブコードがないときは、絶対にでっち上げないでください。",
    restoreHeading: "## セーブデータの復元（訪問者のブラウザで完了済み）",
    restoreRule: (summary) =>
      `訪問者はセーブコードを貼り付け、ブラウザ側で確認を押したため、セーブデータはすでに復元されています。復元後の状態サマリー：${summary}。復元できたことを伝え、サマリーの要点（スター数、家具とレベル、現在の衣装、スタンプ数、ガーデンの収穫、親密度の経験値）を自然な言葉で報告してください。復元は訪問者がローカルで確認してページが実行したもので、あなたが直接行ったとは言わないでください。`,
    hasHeading: "## 訪問者がセーブコードを持っていると言っています（このターンだけブラウザがマーク）",
    hasRule:
      "訪問者は手元にセーブコードがあり、それで進捗を復元したいと言っています。短く一言だけ、セーブコードをそのままチャットに貼り付けて送ってほしいと伝えてください（例：いいですよ、セーブコードを貼り付けて送ってください）。他の質問はせず、別の情報も求めず、コードを送ったり作ったりしないでください——貼り付け後はページ側でローカルに検証して確認カードが表示され、復元は本人の確認後にローカルで完了します。",
  },
  en: {
    codeHeading: "## The visitor's save code (attached by their browser for this turn only)",
    codeRule:
      "Rule: when the visitor asks for their save code, send them the string above verbatim — put it in a code block so it is easy to copy, and do not change, drop, re-case, or add/remove a single character or hyphen. It is their own save and can only come from this string; when no save code is provided in context, never invent one.",
    restoreHeading: "## Save restored (already completed in the visitor's browser)",
    restoreRule: (summary) =>
      `The visitor pasted a save code into the chat and confirmed locally, so their save has already been restored in their browser. Restored-state summary: ${summary}. Confirm the restore succeeded and report the key points from the summary in natural words (stars, furniture and levels, current outfit, stamp count, garden harvests, intimacy XP). The restore was executed by the page after the visitor's local confirmation — do not claim you performed it yourself.`,
    hasHeading: "## The visitor says they have a save code (flagged by their browser for this turn only)",
    hasRule:
      "The visitor says they have a save code and wants to restore their progress with it. Reply with one short line asking them to paste the save code right into the chat (e.g. \"Sure — paste your save code here and send it over\"). Do not ask anything else, do not ask for any other information, and do not send or invent any code — once they paste it, the page validates it locally and shows a confirmation card, and the restore runs locally after they confirm.",
  },
};

export function buildSaveContext(
  locale: LingLocale,
  input: { saveCode?: unknown; saveRestore?: unknown; saveHas?: unknown },
): string {
  const t = TEXT[locale];
  const parts: string[] = [];

  // 访客表示「我有存档码」：只认严格布尔 true（前端命中 SAVE_HAS 意图时才带），
  // 效果是请慕斯开口要码——不附带任何码本身，与 saveCode 互斥（前端保证不同轮）。
  if (input.saveHas === true) {
    parts.push(`${t.hasHeading}\n${t.hasRule}`);
  }

  if (
    typeof input.saveCode === "string" &&
    input.saveCode.length <= SAVE_CODE_MAX &&
    SAVE_CODE_PATTERN.test(input.saveCode)
  ) {
    parts.push(`${t.codeHeading}\n\`\`\`\n${input.saveCode}\n\`\`\`\n${t.codeRule}`);
  }

  if (typeof input.saveRestore === "string") {
    const summary = input.saveRestore
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, RESTORE_MAX);
    if (summary) parts.push(`${t.restoreHeading}\n${t.restoreRule(summary)}`);
  }

  return parts.join("\n\n");
}
