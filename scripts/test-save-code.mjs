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

// 9) 验收事故回归（2026-12-05 实点验收）：验收方从页面读到的码恰好 100 字符，
//    粘贴后报 bad_checksum，一度被误判为「站点生成的码过不了自家校验」。
//    事后查明：这串码是一份真实长码被读取环节截断到 100 字符的前缀——其载荷
//    解压后正是 canonical bundle JSON 的开头（{"v":1,"d":[["muse_guestbook_posted"…），
//    站点编解码本身无分叉（同日在生产站用真实浏览器复验全链路通过）。
//    本用例把这串原文钉死：截断码必须被 bad_checksum 拦下，绝不许静默解开。
const ACCEPTANCE_TRUNCATED =
  "MS1-FF5S-E5RC-HIYS-YITE-EI5F-WWZC-NV2X-GZK7-M52W-K43U-MJXW-6227-OBXX-G5DF-MQRC-YIRR-EJOS-ZBAA-DYMG-2";
ok("acceptance fixture is exactly 100 chars", ACCEPTANCE_TRUNCATED.length === 100);
const rAcc = decodeSaveCode(ACCEPTANCE_TRUNCATED);
ok(
  "acceptance truncated code rejected as bad_checksum",
  !rAcc.ok && rAcc.reason === "bad_checksum",
  rAcc.ok ? "居然解开了" : rAcc.reason,
);

// 10) 截断性质：完整码的任何前缀截断都不许解开（防「读一半的码」被当成有效存档）
for (const n of [100, 200, 400, Math.floor(code.length / 2)]) {
  if (n >= code.length) continue;
  const r = decodeSaveCode(code.slice(0, n));
  ok(`prefix truncated at ${n} rejected`, !r.ok, r.ok ? "居然解开了" : r.reason);
}

// 11) 同源守卫：页面编码端与校验端必须共用 lib/save-code-codec.mjs 同一份实现。
//     lib/save-code.ts 只能从 codec 导入编解码；base32 字母表字面量只许出现在
//     codec 本体（lib/components/app 范围内），防止日后有人再写一份分叉实现。
import { readFileSync, readdirSync } from "node:fs";
const repoRoot = new URL("../", import.meta.url);
const saveCodeTs = readFileSync(new URL("lib/save-code.ts", repoRoot), "utf8");
ok(
  "lib/save-code.ts imports codec from ./save-code-codec.mjs",
  /from\s+["']\.\/save-code-codec\.mjs["']/.test(saveCodeTs),
);
const B32_LITERAL = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const offenders = [];
const walk = (dirUrl) => {
  for (const ent of readdirSync(dirUrl, { withFileTypes: true })) {
    const child = new URL(ent.name + (ent.isDirectory() ? "/" : ""), dirUrl);
    if (ent.isDirectory()) {
      if (ent.name === "node_modules" || ent.name === ".next") continue;
      walk(child);
    } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(ent.name)) {
      const p = child.pathname;
      if (p.endsWith("lib/save-code-codec.mjs")) continue;
      if (readFileSync(child, "utf8").includes(B32_LITERAL)) offenders.push(p);
    }
  }
};
for (const top of ["lib/", "components/", "app/"]) walk(new URL(top, repoRoot));
ok("no forked base32 implementation outside codec", offenders.length === 0, offenders.join(", "));

console.log(failures === 0 ? "[SAVE CODE] ALL OK" : `[SAVE CODE] ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
