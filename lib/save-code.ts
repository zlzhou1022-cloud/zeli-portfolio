// 存档码（2026-12-05 站长批准定版，方案见 goals 文档 2026-12-05-save-code-decision.md）：
// key 本身即存档、无服务器——把本站全部玩法进度打包成一串 MS1- 开头的码，
// 换设备/清缓存后粘贴即可恢复。编解码在 lib/save-code-codec.mjs（纯函数，
// 与 scripts/test-save-code.mjs 自检共用同一份实现）；本文件只管浏览器侧：
// 盘点状态键、收集/应用 localStorage、生成恢复摘要、聊天意图识别。
//
// （实现前逐个在代码里核实）
// muse_room_v1 小屋存档（lib/room.ts ROOM_KEY）：星星钱包/家具等级与
// 展示/装修基金/点心/签到连签/照顾/ Dash 与猜县日结/
// 每日发现/家具互动计数/每周愿望/亲密度经验/三围与结算时刻
// muse_garden_v1 花园存档（lib/garden.ts GARDEN_KEY）：花盆/种子/图鉴/累计收获
// muse_memories_v1 回忆册（lib/memories.ts MEMORIES_KEY）：里程碑事件流
// muse_outfit 当前服装（lib/outfit.ts OUTFIT_KEY）
// muse_stamps 猜县集章（lib/outfit.ts / prefecture-game STAMPS_KEY）
// ling_game_best 向上冲最高分（lib/outfit.ts / ling-game BEST_KEY）
// muse_quiz_correct 猜县答对过标记（lib/outfit.ts QUIZ_CORRECT_KEY，服装解锁源）
// muse_guestbook_posted 留言板发帖标记（lib/outfit.ts GUESTBOOK_KEY，服装解锁源）
// muse_toasted_<服装> 解锁 toast 已弹标记（lib/outfit.ts TOASTED_PREFIX，前缀枚举）
//
//
// muse_room_v1_backup 一期迁移备份（room 的副本，派生数据）
// muse_owner_mode 站长模式——权限开关，绝不能随可分享的码流转
// chat_history / chat_session_id 聊天会话，不是玩法进度
// ling_mascot_hidden / ling_mascot_invited / muse_pet_pos / muse_pet_pos_ver /
// muse_page_seen 桌宠位置与界面偏好，不是进度

import {
decodeSaveCode,
encodeBundle,
extractSaveCode,
type SaveBundle,
type SaveDecodeResult,
} from "./save-code-codec.mjs";

export const SAVE_CODE_KEYS = [
"ling_game_best",
"muse_garden_v1",
"muse_guestbook_posted",
"muse_memories_v1",
"muse_outfit",
"muse_quiz_correct",
"muse_room_v1",
"muse_stamps",
] as const;

export const SAVE_CODE_KEY_PREFIXES = ["muse_toasted_"] as const;

const KNOWN_KEYS: ReadonlySet<string> = new Set(SAVE_CODE_KEYS);

function isCoveredKey(key: string): boolean {
return KNOWN_KEYS.has(key) || SAVE_CODE_KEY_PREFIXES.some((p) => key.startsWith(p));
}

/** 收集当前全部进度为 bundle（条目按键盘序；状态不变则结果恒定）。 */
export function collectSaveBundle(): SaveBundle {
const entries: [string, string][] = [];
if (typeof window!== "undefined") {
const keys: string[] = [];
for (const k of SAVE_CODE_KEYS) {
if (localStorage.getItem(k)!== null) keys.push(k);
}
for (let i = 0; i < localStorage.length; i++) {
const k = localStorage.key(i);
if (k && SAVE_CODE_KEY_PREFIXES.some((p) => k.startsWith(p))) keys.push(k);
}
keys.sort();
for (const k of keys) {
const v = localStorage.getItem(k);
if (v!== null) entries.push([k, v]);
}
}
return { v: 1, d: entries};
}

/** 当前存档码（实时快照：每次调用都按当前状态现算）。 */
export function generateSaveCode(): string {
return encodeBundle(collectSaveBundle());
}

export interface SaveSummary {
stars: number | null;
/** 家具等级（槽位 id → 等级），只含已拥有的 */
furniture: Record<string, number>;
/** 家具总等级（确认卡展示用） */
furnitureLevels: number;
outfit: string | null;
stamps: number;
harvests: number | null;
intimacyXp: number | null;
}

export function summarizeBundle(bundle: SaveBundle): SaveSummary {
const map = new Map(bundle.d);
const summary: SaveSummary = {
stars: null,
furniture: {},
furnitureLevels: 0,
outfit: map.get("muse_outfit")?? null,
stamps: 0,
harvests: null,
intimacyXp: null,
};
try {
const roomRaw = map.get("muse_room_v1");
if (roomRaw) {
const room = JSON.parse(roomRaw) as {
stars?: unknown;
levels?: Record<string, unknown>;
intimacyXp?: unknown;
};
if (typeof room.stars === "number") summary.stars = room.stars;
if (typeof room.intimacyXp === "number") summary.intimacyXp = room.intimacyXp;
if (room.levels && typeof room.levels === "object") {
for (const [id, lv] of Object.entries(room.levels)) {
if (typeof lv === "number" && lv >= 1) {
summary.furniture[id] = lv;
summary.furnitureLevels += lv;
}
}
}
}
} catch {
/* 摘要算不出不挡恢复，字段留空 */
}
try {
const stampsRaw = map.get("muse_stamps");
if (stampsRaw) {
const arr: unknown = JSON.parse(stampsRaw);
if (Array.isArray(arr)) summary.stamps = arr.filter((x) => typeof x === "string").length;
}
} catch {
/* 同上 */
}
try {
const gardenRaw = map.get("muse_garden_v1");
if (gardenRaw) {
const g = JSON.parse(gardenRaw) as { totalHarvests?: unknown};
if (typeof g.totalHarvests === "number") summary.harvests = g.totalHarvests;
}
} catch {
/* 同上 */
}
return summary;
}

export type InspectResult =
| { ok: true; bundle: SaveBundle; summary: SaveSummary}
| { ok: false; reason: string; version?: number | null};

const JSON_SAVE_KEYS = ["muse_room_v1", "muse_garden_v1", "muse_memories_v1"];

/** 校验一串存档码（可嵌在文本里）：编解码校验 + 键白名单 + JSON 存档形状。 */
export function inspectSaveCode(text: string): InspectResult {
const decoded: SaveDecodeResult = decodeSaveCode(text);
if (!decoded.ok) return { ok: false, reason: decoded.reason, version: decoded.version};
const { bundle} = decoded;
for (const [key, value] of bundle.d) {
if (!isCoveredKey(key)) return { ok: false, reason: "bad_payload"};
if (JSON_SAVE_KEYS.includes(key)) {
try {
const parsed: unknown = JSON.parse(value);
if (!parsed || typeof parsed!== "object" || Array.isArray(parsed)) {
return { ok: false, reason: "bad_payload"};
}
} catch {
return { ok: false, reason: "bad_payload"};
}
}
}
return { ok: true, bundle, summary: summarizeBundle(bundle)};
}

/** 应用存档（快照语义）：码里有的键写入、覆盖范围内码里没有的键清除，
* 让恢复后的状态与码生成时一字不差。调用方必须先经用户确认再调本函数。 */
export function applySaveCode(text: string): InspectResult {
const inspected = inspectSaveCode(text);
if (!inspected.ok) return inspected;
if (typeof window === "undefined") return { ok: false, reason: "bad_payload"};
const inBundle = new Map(inspected.bundle.d);
for (const key of SAVE_CODE_KEYS) {
const v = inBundle.get(key);
if (v!== undefined) localStorage.setItem(key, v);
else localStorage.removeItem(key);
}
// 前缀键（toast 标记）：先清掉现有的，再按码写入，保证快照语义
const existing: string[] = [];
for (let i = 0; i < localStorage.length; i++) {
const k = localStorage.key(i);
if (k && SAVE_CODE_KEY_PREFIXES.some((p) => k.startsWith(p))) existing.push(k);
}
for (const k of existing) localStorage.removeItem(k);
for (const [key, value] of inspected.bundle.d) {
if (SAVE_CODE_KEY_PREFIXES.some((p) => key.startsWith(p))) localStorage.setItem(key, value);
}
window.dispatchEvent(new CustomEvent("muse:save-restored"));
return inspected;
}

/** 摘要压成一行事实串（给慕斯当上下文报告用，语言中立、只报数字与 id）。 */
export function summaryContextLine(summary: SaveSummary): string {
const furniture = Object.entries(summary.furniture)
.map(([id, lv]) => `${id} Lv${lv}`)
.join(", ");
return [
`stars=${summary.stars?? "?"}`,
`furniture=${furniture || "none"}`,
`outfit=${summary.outfit?? "default"}`,
`stamps=${summary.stamps}`,
`gardenHarvests=${summary.harvests?? "?"}`,
`intimacyXp=${summary.intimacyXp?? "?"}`,
].join("; ");
}

// ---------------------------------------------------------------- 聊天意图

/** 访客这句话是否在聊存档码（问码/备份/恢复）：命中时前端才把当前码随
* 请求带上（不每轮携带，省额度）。宁可略宽——误带只是多花一点提示词。 */
const SAVE_ASK_PATTERN =
/(存档码|存档|备份码|备份进度|セーブコード|バックアップコード|セーブデータ|save\s*code|backup\s*code)/i;

export function looksLikeSaveCodeAsk(text: string): boolean {
return SAVE_ASK_PATTERN.test(text);
}

/** 访客这句话是否在表示「我手里有存档码」（想拿它恢复）：命中时前端不带
* 当前码，而是给服务端一个 saveHas 标记，让慕斯开口请他把码粘贴过来。
* 与问码区分：问码是「把我的码给我」，有码是「我要用我手里的码恢复」——
* 两者都会命中 SAVE_ASK_PATTERN 的宽口径，所以调用方必须先查本函数再查问码。
* 否定形（没有存档码／持っていません）不算有码。 */
const SAVE_HAS_PATTERN =
/(我有(一[个份])?存档码|存档码我有|セーブコードを持って(?!いない|いません)|セーブコードがある|i have a save code|i'?ve got a save code)/i;

export function looksLikeSaveCodeHas(text: string): boolean {
return SAVE_HAS_PATTERN.test(text);
}

/** 从访客消息里找存档码（贴码恢复入口）：返回归一化候选或 null。 */
export function findSaveCodeInText(text: string): string | null {
return extractSaveCode(text);
}
