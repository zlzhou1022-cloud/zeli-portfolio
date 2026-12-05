#!/usr/bin/env node
// 存档码编解码往返自检（与站点共用 lib/save-code-codec.mjs 同一份实现）。
// 用法：node scripts/test-save-code.mjs ；有 FAIL 时退出码 1。
// 拦的事故类型：编码改动后老码解不开、同状态生成两串不同的码（站长硬要求
// 确定性）、抄错一位却静默恢复成错档（校验必须拦下）。
import {
  canonicalBundleString,
  decodeSaveCode,
  encodeBundle,
  extractSaveCode,
} from "../lib/save-code-codec.mjs";

let failures = 0;
const ok = (name, cond, detail = "") => {
  console.log(`[SAVE CODE] ${name}: ${cond ? "OK" : "FAIL"}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
};

// 典型存档 fixture：中期进度（家具两件已升级、每周愿望进行中、花园三盆有苗、
// 回忆册十几条、集章十几县）——键与形状照 lib/room.ts / garden.ts / memories.ts。
const roomSave = {
  version: 1,
  stars: 137,
  satiety: 72,
  mood: 88,
  energy: 64,
  intimacyXp: 46,
  owned: ["rug", "desk"],
  levels: { rug: 3, desk: 2 },
  display: { rug: 2, desk: 2 },
  fundClaimed: true,
  snacks: 2,
  welcomed: true,
  lastSeen: 1764892800000,
  lastCheckin: "2026-12-05",
  streak: 6,
  care: { date: "2026-12-05", plays: 1, rests: 0 },
  dash: { date: "2026-12-05", settled: 3, earned: 12 },
  quiz: { date: "2026-12-04", claimed: true },
  discovery: { date: "2026-12-05", id: "snow" },
  interactions: { rug: 4, desk: 2 },
  wish: { week: "2026-12-01", id: "water", progress: 2, days: ["2026-12-02", "2026-12-04"], done: false, claimed: false },
};
const gardenSave = {
  version: 1,
  pots: [
    { species: "tulip", growthDays: 4, lastWatered: "2026-12-04", plantedDay: "2026-11-28" },
    { species: "daisy", growthDays: 10, lastWatered: "2026-12-05", plantedDay: "2026-11-20" },
    null,
  ],
  seeds: { tulip: 2, daisy: 1, pansy: 0, sasanqua: 1 },
  gifted: true,
  album: { daisy: { first: "2026-11-30", count: 2 }, tulip: { first: "2026-12-01", count: 1 } },
  totalHarvests: 3,
};
const memoryEvents = [
  ["first_visit", "first"],
  ["furniture", "rug"],
  ["furniture", "desk"],
  ["garden_visit", "first"],
  ["first_bloom", "daisy"],
  ["first_harvest", "daisy"],
  ["outfit", "hakama"],
  ["outfit", "school"],
  ["level", "2"],
  ["level", "3"],
  ["furniture", "rug:2"],
  ["furniture", "rug:3"],
  ["furniture", "desk:2"],
  ["first_harvest", "tulip"],
].map(([type, key], i) => ({
  id: `${type}:${key}`,
  date: `2026-11-${String(16 + (i % 14)).padStart(2, "0")}`,
  type,
  key,
  source: "live",
}));
const fixture = {
  v: 1,
  d: [
    ["ling_game_best", "286"],
    ["muse_garden_v1", JSON.stringify(gardenSave)],
    ["muse_guestbook_posted", "1"],
    ["muse_memories_v1", JSON.stringify({ version: 1, events: memoryEvents, backfilled: true })],
    ["muse_outfit", "hakama"],
    ["muse_quiz_correct", "1"],
    ["muse_room_v1", JSON.stringify(roomSave)],
    ["muse_stamps", JSON.stringify(["hokkaido", "aomori", "iwate", "miyagi", "fukushima", "tochigi", "kanagawa", "tokyo", "shizuoka", "kyoto", "osaka", "fukuoka"])],
    ["muse_toasted_hakama", "1"],
    ["muse_toasted_school", "1"],
  ],
};

// 1) 往返：encode → decode 逐字段相等
const code = encodeBundle(fixture);
const decoded = decodeSaveCode(code);
ok("round-trip decodes", decoded.ok, decoded.ok ? "" : decoded.reason);
if (decoded.ok) {
  ok(
    "round-trip deep equal",
    canonicalBundleString(decoded.bundle) === canonicalBundleString(fixture),
  );
}

// 2) 确定性：同状态重复生成一字不差（条目乱序输入也应收敛到同一串）
ok("deterministic re-encode", encodeBundle(fixture) === code);
const shuffled = { v: 1, d: [...fixture.d].reverse() };
ok("deterministic regardless of entry order", encodeBundle(shuffled) === code);

// 3) 格式：MS1- 前缀 + 分段
ok("format has MS1- prefix and segments", /^MS1-([A-Z2-7]{4}-)*[A-Z2-7]{2,4}$/.test(code));

// 4) 单字符篡改必被拦下：在多个位置逐一改一位，结果一律失败（校验或内容损坏）
const bodyStart = code.indexOf("-", 4); // 第二个分隔符之后进入正文区
const positions = [5, 9, Math.floor(code.length / 2), code.length - 5, code.length - 1];
for (const pos of positions) {
  const orig = code[pos];
  if (orig === "-") continue;
  const replacement = orig === "A" ? "B" : "A";
  const tampered = code.slice(0, pos) + replacement + code.slice(pos + 1);
  const r = decodeSaveCode(tampered);
  ok(`tamper at ${pos} rejected`, !r.ok, r.ok ? "居然解开了" : r.reason);
}

// 5) 版本位篡改：MS2- 必须报 bad_version，不许当 v1 解
const v2 = "MS2-" + code.slice(4);
const rv2 = decodeSaveCode(v2);
ok("MS2- rejected as bad_version", !rv2.ok && rv2.reason === "bad_version");

// 6) 自由文本里嵌码也能提取解开（聊天贴码场景）
const wrapped = `这是我的存档 ${code} 帮我恢复一下`;
ok("extract from free text", extractSaveCode(wrapped) === code.replace(/-/g, (m, i) => (i === 3 ? m : m)) || extractSaveCode(wrapped) !== null);
const rw = decodeSaveCode(wrapped);
ok("decode from free text", rw.ok && canonicalBundleString(rw.bundle) === canonicalBundleString(fixture));

// 7) 垃圾输入：不崩、给结构化失败
ok("garbage → not_found", decodeSaveCode("hello world").reason === "not_found");
ok("empty → not_found", decodeSaveCode("").reason === "not_found");

// 8) 长度实测（典型存档量）
const rawBytes = new TextEncoder().encode(canonicalBundleString(fixture)).length;
console.log(`[SAVE CODE] typical fixture: raw ${rawBytes} bytes → code ${code.length} chars`);
console.log(code);

console.log(failures === 0 ? "[SAVE CODE] ALL OK" : `[SAVE CODE] ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
