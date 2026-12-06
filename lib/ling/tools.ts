import { tool} from "ai";
import { z} from "zod";
import { getAllProjects} from "@/lib/lab-data";
import { getAllTrips, getTripById} from "@/lib/travel-data";
import { getPrefecture} from "@/lib/prefectures";
import cnMessages from "@/messages/cn.json";
import jpMessages from "@/messages/jp.json";
import enMessages from "@/messages/en.json";
import type { LingLocale} from "./knowledge";
import {
getPhotoRecords,
getTripPhotoRecords,
isPrimaryFor,
triggeredConcepts,
} from "./photo-data";

// 工具总开关（配置级止血）：改 false 后 route 不传 tools，慕斯退回 PR-C 的纯文本行为，
// 无需 revert 即可下线工具调用（规格 §6 Phase 4）。
export const LING_TOOLS_ENABLED = true;

// 披露白名单与 knowledge.ts 相同：只读 messages 的 Projects / Trips、
// lib/lab-data.ts、lib/travel-data.ts，不引入任何其他数据源。
type MessagesShape = typeof cnMessages;

const MESSAGES: Record<LingLocale, MessagesShape> = {
cn: cnMessages as MessagesShape,
jp: jpMessages as unknown as MessagesShape,
en: enMessages as unknown as MessagesShape,
};

function tripTitle(locale: LingLocale, tripId: string): string {
const m = MESSAGES[locale];
const t = m.Trips[tripId as keyof typeof m.Trips] as { title: string} | undefined;
return t?.title?? tripId;
}

function tripCaptions(locale: LingLocale, tripId: string): string[] {
const m = MESSAGES[locale];
const t = m.Trips[tripId as keyof typeof m.Trips] as
| { title: string; photos: Record<string, string>}
| undefined;
if (!t) return [];
const trip = getTripById(tripId);
if (!trip) return [];
return trip.photos
.map((photo, i) => {
const caption = t.photos[String(i + 1)];
if (!caption) return null;
return photo.desc? `${caption}`: caption;
})
.filter((c): c is string => Boolean(c));
}

const SEASON_MONTHS: Record<string, number[]> = {
spring: [3, 4, 5],
summer: [6, 7, 8],
autumn: [9, 10, 11],
winter: [12, 1, 2],
};

// navigate_to 白名单：只允许这些站内页面（单篇游记单独校验 id 存在）。
const STATIC_PATHS = ["", "/profile", "/lab", "/games", "/games/prefecture-game", "/games/room", "/games/room/furniture", "/games/garden", "/games/garden/shop", "/wardrobe", "/collection", "/travels", "/guestbook"];

function normalizeNavPath(locale: LingLocale, raw: string): string | null {
let p = raw.trim();
if (!p.startsWith("/")) p = `/${p}`;
// 去掉可能自带的 locale 前缀，统一用当前 locale 重拼。
const seg = p.split("/").filter(Boolean);
if (seg.length > 0 && (seg[0] === "cn" || seg[0] === "jp" || seg[0] === "en")) {
seg.shift();
}
const rest = seg.length? `/${seg.join("/")}`: "";
if (STATIC_PATHS.includes(rest)) {
return `/${locale}${rest}`;
}
if (rest.startsWith("/travels/")) {
const tripId = rest.slice("/travels/".length);
if (tripId && getTripById(tripId)) return `/${locale}${rest}`;
return null;
}
return null;
}

export function createLingTools(locale: LingLocale) {
return {
list_trips: tool({
description:
"List all travel stories (id, title, date, photo count, path). Use when asked what travel stories exist.",
inputSchema: z.object({}),
execute: async () => {
const trips = getAllTrips().map((trip) => ({
id: trip.id,
title: tripTitle(locale, trip.id),
date: trip.date,
photoCount: trip.photos.length,
path: `/${locale}/travels/${trip.id}`,
}));
return { trips};
},
}),

get_trip_detail: tool({
description:
"Full detail of one trip: every photo as a structured record (number, caption, place, prefecture, concept tags, direct link). Use for questions about a specific trip or any specific photo in it. Unknown id returns not-found — never invent.",
inputSchema: z.object({
tripId: z.string().describe("Trip id, e.g. tohoku-feb-2026 (get ids from list_trips)"),
}),
execute: async ({ tripId}) => {
const trip = getTripById(tripId);
if (!trip) {
return { found: false, tripId, note: "No travel story with this id exists on the site."};
}
return {
found: true,
id: trip.id,
title: tripTitle(locale, trip.id),
date: trip.date,
photoCount: trip.photos.length,
path: `/${locale}/travels/${trip.id}`,
photos: getTripPhotoRecords(locale, trip.id).map((r) => ({
photo: r.photo,
caption: r.caption,
keyword: r.keyword,
place: r.place,
prefecture: r.prefecture,
tags: r.subjectTags,
path: r.path,
})),
// 注：related 不进 get_trip_detail 返回——同一辑内按 place 字段即可分组，
// 而逐条附关联图说会让大相册（如九州 23 张）的工具结果膨胀到 ~3.2K token，
// 叠加 system 后单次请求会撞 Groq 免费档 8K TPM 上限（2026-12-05 A/B 实测）。
// 关联照片只在 search_photos 里以 {photo, path} 瘦身形式附带。
};
},
}),

list_projects: tool({
description:
"List lab projects (title, description, tags, URL). Use when asked what projects Zeli has built.",
inputSchema: z.object({}),
execute: async () => {
const m = MESSAGES[locale];
const projects = getAllProjects().map((project) => {
const t = m.Projects[project.id as keyof typeof m.Projects] as
| { title: string; description: string}
| undefined;
return {
id: project.id,
title: t?.title?? project.title,
description: t?.description?? project.description,
tags: project.tags,
url: project.url,
path: `/${locale}/lab`,
};
});
return { projects};
},
}),

recommend_trip: tool({
description:
"Recommend a trip by season/theme; server returns ranked candidates, you pick one and explain why.",
inputSchema: z.object({
season: z
.enum(["spring", "summer", "autumn", "winter"])
.optional()
.describe("Season, if any"),
theme: z
.string()
.optional()
.describe("Theme keyword, e.g. snow, festival, food, shrine"),
}),
execute: async ({ season, theme}) => {
const scored = getAllTrips().map((trip) => {
let score = 0;
const reasons: string[] = [];
if (season) {
const month = new Date(trip.date).getMonth() + 1;
if (SEASON_MONTHS[season]?.includes(month)) {
score += 2;
reasons.push(`season:${season}`);
}
}
if (theme) {
// 地点优先（2026-11-19）：主题词命中县名/地点名时权重高于季节与一般主题词。
const placeHaystack = trip.photos
.map((p) => [p.place.cn, p.place.jp, p.place.en, getPrefecture(p.prefecture)?.cn ?? "", getPrefecture(p.prefecture)?.jp ?? "", getPrefecture(p.prefecture)?.en ?? ""].join(" "))
.join(" ");
if (placeHaystack.includes(theme)) {
score += 3;
reasons.push(`place:${theme}`);
}
const haystack = [
tripTitle(locale, trip.id),
...trip.photos.map((p) => p.desc),
...tripCaptions(locale, trip.id),
].join(" ");
if (haystack.includes(theme)) {
score += 2;
reasons.push(`theme:${theme}`);
}
}
return {
id: trip.id,
title: tripTitle(locale, trip.id),
date: trip.date,
photoCount: trip.photos.length,
path: `/${locale}/travels/${trip.id}`,
score,
reasons,
};
});
// 同分候选用随机次序打破平局（2026-12-05）：否则日期降序会让东北在冬季同分时永远排第一，慕斯每次都推它。
const tieJitter = new Map(scored.map((s) => [s, Math.random()]));
scored.sort((a, b) => b.score - a.score || (tieJitter.get(a) ?? 0) - (tieJitter.get(b) ?? 0));
const matched = scored.filter((s) => s.score > 0);
if (matched.length === 0) {
// 空结果纪律：不许把不相关的游记当匹配递出去；只给全量简表供她如实说明。
return {
candidates: [],
exactMatch: false,
allTrips: scored.map((s) => ({ title: s.title, date: s.date })),
note: "No trip matches. Say so honestly; you may name what exists (allTrips) but never present an unrelated trip as a match.",
};
}
return {
candidates: matched,
exactMatch: true,
note: "Candidates ranked by the server; pick the best one and explain why.",
};
},
}),

search_photos: tool({
description:
"Search ALL photos across every trip in the structured photo index (captions, places, prefectures, keywords, concept tags). Optional filters: prefecture (name in any language or id), tripId (one album), tag (concept id: snow, sea, onsen, festival, shrine, temple, food, night, bridge, train, mountain, castle, sakura, autumn-leaves). query may be omitted when a filter is given (browse mode: lists photos matching the filter). Returns matches with direct links, concept tags and same-place related photos; empty means none — never invent a photo.",
inputSchema: z.object({
query: z.string().optional().describe("Keyword to search for, in any language, e.g. 海, 神社, sea, shrine, 桜島. May be omitted if a filter (tag/prefecture/tripId) is given."),
limit: z.number().optional().describe("Max results (default 5, max 10)"),
prefecture: z.string().optional().describe("Restrict to one prefecture (name in any language, or id like aomori)"),
tripId: z.string().optional().describe("Restrict to one trip/album id"),
tag: z.string().optional().describe("Restrict to one concept tag id, e.g. onsen, snow, train"),
}),
execute: async ({ query, limit, prefecture, tripId, tag}) => {
// 规范化（NFKC+小写+去空格）抹平全半角/大小写差异；同义词组做跨语言扩展
// （2026-11-19 与 ChatGPT 讨论定的低成本方案，词条按本站照片实际主题选）。
const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
const SYNONYM_GROUPS: string[][] = [
["雪", "雪景", "雪景色", "snow", "snowy"],
["海", "海岸", "海边", "sea", "ocean", "coast", "beach"],
["祭", "祭典", "まつり", "festival"],
["神社", "shrine"],
["寺", "寺院", "寺庙", "temple"],
["美食", "料理", "グルメ", "food", "cuisine"],
["夜景", "夜", "night", "nightscape"],
["樱花", "桜", "さくら", "sakura", "cherryblossom"],
["红叶", "紅葉", "枫叶", "もみじ", "autumnleaves", "foliage"],
["桥", "橋", "bridge"],
["电车", "電車", "火车", "列车", "train", "tram"],
["鸟居", "鳥居", "torii"],
["温泉", "溫泉", "onsen", "hotspring", "地狱", "地獄", "足汤", "足湯", "露天风吕", "露天風呂", "源泉"],
];
const q = norm((query ?? "").trim());
const max = Math.min(Math.max(limit ?? 5, 1), 10);
// 无关键词且无任何过滤 = 无效查询；只有过滤时进浏览模式（按过滤列出）。
const browseMode = !q;
if (browseMode && !tag && !prefecture && !tripId) {
return { found: false, results: [], note: "Empty query."};
}
if (tripId && !getTripById(tripId)) {
return { found: false, results: [], note: `No travel story with id ${tripId} exists on the site.`};
}
const tokens = (query ?? "").toLowerCase().split(/[\s,、，]+/).map((t) => norm(t)).filter((t) => t.length >= 1);
// 查询命中的同义词组：组内其他词也算命中（权重低一档）。
const expanded = new Set<string>();
for (const group of SYNONYM_GROUPS) {
const g = group.map(norm);
if (g.some((term) => q.includes(term) || tokens.some((tok) => tok === term))) {
g.forEach((term) => expanded.add(term));
}
}
// 概念层（2026-12-05 第二批）：查询触发的概念 + 结构化记录的派生标签，
// 让「按标签找」与「本体/顺带」判定不再只覆盖温泉一类。
// 浏览模式（无关键词、只有过滤）时，用过滤的 tag 本身作为触发概念判本体。
const concepts = browseMode && tag ? [norm(tag)] : triggeredConcepts(query ?? "");
type Hit = { tripId: string; title: string; photo: number; caption: string; place: string; prefecture: string; tags: string[]; path: string; score: number; primary: boolean; related?: unknown };
const hits: Hit[] = [];
for (const r of getPhotoRecords(locale, tripId)) {
// 硬过滤：县 / 标签（相册已由 getPhotoRecords 的 tripId 参数限定）。
if (prefecture) {
const want = norm(prefecture).replace(/(县|県|都|府)$/, "");
const pref = getPrefecture(r.prefectureId);
const names = [r.prefectureId, pref?.cn ?? "", pref?.jp ?? "", pref?.en ?? ""]
.map((n) => norm(n).replace(/(县|県|都|府)$/, ""));
if (!names.some((n) => n === want || n.includes(want) || want.includes(n))) continue;
}
if (tag && !r.tags.includes(norm(tag))) continue;
const fields: { text: string; weight: number}[] = [
{ text: r.caption, weight: 3 },
{ text: r.placeVariants, weight: 3 },
{ text: r.keyword, weight: 2 },
{ text: r.prefectureVariants, weight: 2 },
{ text: r.tripTitle, weight: 1 },
];
let score = 0;
if (!browseMode) {
for (const f of fields) {
const hay = norm(f.text);
if (hay.includes(q)) { score += f.weight; }
else if (tokens.length > 1 && tokens.some((tok) => tok.length >= 2 && hay.includes(tok))) { score += f.weight - 1; }
for (const term of expanded) {
if (term !== q && hay.includes(term)) { score += Math.max(f.weight - 1, 1); break; }
}
}
} else {
// 浏览模式：通过过滤的记录一律入选，本体优先排序。
score = 1;
}
// 标签命中：查询词属于某概念、且照片带该概念的派生标签 → 中权重加分。
for (const cid of concepts) {
if (r.tags.includes(cid)) { score += 2; break; }
}
// 本体判定 = 照片本体就是所找的东西（手工 tags 或本体短标签命中概念），
// 权重最高并标 primary，与「说明里顺带出现该词」（温泉蛋、地狱蒸）区分开。
let primary = false;
for (const cid of concepts) {
if (isPrimaryFor(r, cid)) { primary = true; break; }
}
if (primary) score += 6;
if (score > 0) {
hits.push({
tripId: r.tripId,
title: r.tripTitle,
photo: r.photo,
caption: r.caption,
place: r.place,
prefecture: r.prefecture,
tags: r.subjectTags,
path: r.path,
score,
primary,
...(r.related
? { related: r.related.slice(0, 2).map((rel) => ({ photo: rel.photo, path: rel.path })) }
: {}),
});
}
}
hits.sort((a, b) => Number(b.primary) - Number(a.primary) || b.score - a.score);
const results = hits.slice(0, max).map(({ score, ...rest }) => rest);
return {
found: results.length > 0,
results,
note:
results.length > 0
? browseMode
? "These photos really exist and match the filter you gave; link each with its path. primary=true results ARE the subject — present first."
: "These photos really exist; link each with its path. primary=true results ARE the subject — present first. Others only matched a word in a caption: present afterwards as related extras, never as the subject. Each result's related[] lists other photos taken at the same place in the same album."
: "No photo matches in the albums. Say so honestly; do not invent one.",
};
},
}),

navigate_to: tool({
description:
"Show a navigation card to an internal page (no auto-redirect). Valid: home, /profile, /lab, /games, /games/prefecture-game, /games/room, /games/room/furniture, /games/garden, /games/garden/shop, /wardrobe, /collection, /travels, /travels/<tripId>, /guestbook.",
inputSchema: z.object({
path: z.string().describe("Internal path such as /travels/tohoku-feb-2026 or /profile"),
}),
execute: async ({ path}) => {
const normalized = normalizeNavPath(locale, path);
if (!normalized) {
return {
ok: false,
note: "That path is not an allowed internal page. Use a plain Markdown link instead.",
allowed: ["/", "/profile", "/lab", "/games", "/games/prefecture-game", "/games/room", "/games/room/furniture", "/games/garden", "/games/garden/shop", "/wardrobe", "/collection", "/travels", "/travels/<tripId>", "/guestbook"],
};
}
return { ok: true, path: normalized};
},
}),

get_current_time: tool({
description:
"Current date/time in Tokyo (JST) with weekday. Always use for time/date/weekday questions — never guess the time.",
inputSchema: z.object({}),
execute: async () => {
const parts = new Intl.DateTimeFormat("en-US", {
timeZone: "Asia/Tokyo",
year: "numeric",
month: "2-digit",
day: "2-digit",
hour: "2-digit",
minute: "2-digit",
hourCycle: "h23",
weekday: "long",
}).formatToParts(new Date());
const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
const hour = Number(get("hour"));
const dayPeriod =
hour < 5 ? "late night" : hour < 11 ? "morning" : hour < 14 ? "midday" : hour < 18 ? "afternoon" : hour < 23 ? "evening" : "late night";
return {
timezone: "Asia/Tokyo (JST, UTC+9)",
date: `${get("year")}-${get("month")}-${get("day")}`,
time: `${get("hour")}:${get("minute")}`,
weekday: get("weekday"),
dayPeriod,
};
},
}),
};
}
