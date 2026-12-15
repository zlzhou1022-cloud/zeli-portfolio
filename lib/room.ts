// 慕斯的小屋（站长 2026-11-15 定版，与 ChatGPT 评审两轮共识）：
// 养成页的状态与规则全部在这里，组件只负责渲染与调度。四区块：
//   State      —— 存档类型/默认值/版本（localStorage，无后端、无账号）
//   Settlement —— 离线衰减结算（纯函数，24 小时上限，时间回拨按 0、时间戳只进不退）
//   Economy    —— 签到/奖励/购买（事件点调用，带日期标记防重复领取）
//   Activity   —— 活动状态机转移与自动行为选择（纯函数，组件执行）
// 家具的画面配置（图层/锚点）也在本文件 FURNITURE 里——那是资产配置不是存档；
// 访客存档记家具等级（levels）与展示等级（display），owned 为派生值，不存图片路径。
// 原则：状态只让他更想回来、永不惩罚；亲密度永不衰减；衰减下限 15 不见底。

import type { OutfitId } from "@/lib/outfit";
import { isOwnerMode } from "@/lib/owner";

// ---------------------------------------------------------------- State

export const ROOM_KEY = "muse_room_v1";
/** 一期等级化迁移前，老存档原 JSON 的备份键（只写一次，防丢档） */
export const ROOM_BACKUP_KEY = "muse_room_v1_backup";

export type FurnitureId = "rug" | "bookshelf" | "desk" | "plant";
export type SlotId = "rug" | "shelf" | "desk" | "corner";

export interface RoomSave {
  version: 1;
  stars: number;
  /** 饱食 / 心情 / 精力，0–100 */
  satiety: number;
  mood: number;
  energy: number;
  /** 亲密度经验（等级由 xp 现算，永不衰减） */
  intimacyXp: number;
  /** owned 是派生值（level>=1 即拥有，syncOwned 维护），存字段只为兼容老读者 */
  owned: FurnitureId[];
  /** 家具等级（逐槽位独立升级线，1–4；一期 2026-12-05 定稿） */
  levels: Partial<Record<FurnitureId, number>>;
  /** 各槽位当前展示的外观等级（≤ levels，可免费切回任意已达等级） */
  display: Partial<Record<FurnitureId, number>>;
  /** 新手装修基金（一次性 +120 星）是否已领取，新老存档各一次 */
  fundClaimed: boolean;
  snacks: number;
  welcomed: boolean;
  /** 上次结算时刻（ms）；只进不退 */
  lastSeen: number;
  lastCheckin: string | null; // 本地日期 YYYY-MM-DD
  streak: number;
  care: { date: string | null; plays: number; rests: number };
  dash: { date: string | null; settled: number; earned: number };
  quiz: { date: string | null; claimed: boolean };
  discovery: { date: string | null; id: string | null };
  interactions: Partial<Record<FurnitureId, number>>;
  wish: WishState | null;
}

export function defaultSave(now: number): RoomSave {
  return {
    version: 1,
    stars: 0,
    satiety: 80,
    mood: 85,
    energy: 90,
    intimacyXp: 0,
    owned: [],
    levels: {},
    display: {},
    fundClaimed: false,
    snacks: 1,
    welcomed: false,
    lastSeen: now,
    lastCheckin: null,
    streak: 0,
    care: { date: null, plays: 0, rests: 0 },
    dash: { date: null, settled: 0, earned: 0 },
    quiz: { date: null, claimed: false },
    discovery: { date: null, id: null },
    interactions: {},
    wish: null,
  };
}

export function loadSave(now: number): RoomSave {
  if (typeof window === "undefined") return defaultSave(now);
  try {
    const raw = localStorage.getItem(ROOM_KEY);
    if (!raw) return defaultSave(now);
    const parsed = JSON.parse(raw) as Partial<RoomSave>;
    if (parsed.version !== 1) return defaultSave(now);
    // 与默认值合并：老存档缺新字段时不崩
    const save = { ...defaultSave(now), ...parsed } as RoomSave;
    // 一期迁移（2026-12-05 定稿）：家具等级化。老存档没有 levels —— 先把原
    // JSON 备份一份（只写一次），再把 owned 无损映射为 Lv1；此后 owned 只是
    // 派生值（level>=1），由 syncOwned 统一维护，不再单独写入逻辑。
    if (parsed.levels === undefined) {
      try {
        if (!localStorage.getItem(ROOM_BACKUP_KEY)) {
          localStorage.setItem(ROOM_BACKUP_KEY, raw);
        }
      } catch {
        /* 备份失败不挡迁移 */
      }
      save.levels = {};
      save.display = {};
      for (const id of save.owned) {
        if (FURNITURE[id]) {
          save.levels[id] = 1;
          save.display[id] = 1;
        }
      }
    }
    // 等级/展示值域收口（防手改存档写出界值）
    save.levels = { ...save.levels };
    save.display = { ...save.display };
    for (const id of FURNITURE_SLOTS) {
      const lv = save.levels[id];
      if (lv === undefined) continue;
      const clamped = Math.min(MAX_LEVEL, Math.max(1, Math.floor(lv)));
      save.levels[id] = clamped;
      const d = save.display[id];
      save.display[id] =
        d === undefined ? clamped : Math.min(clamped, Math.max(1, Math.floor(d)));
    }
    syncOwned(save);
    return save;
  } catch {
    return defaultSave(now);
  }
}

/** owned 派生维护：等级 ≥1 的槽位即拥有（顺序按家具城陈列序） */
export function syncOwned(save: RoomSave): void {
  save.owned = FURNITURE_SLOTS.filter((id) => (save.levels[id] ?? 0) >= 1);
}

export function persistSave(save: RoomSave) {
  try {
    localStorage.setItem(ROOM_KEY, JSON.stringify(save));
  } catch {
    /* 存不下就算了，不挡玩法 */
  }
}

/** 在任意页面（游戏结算处）读写小屋存档的入口：读→改→存一气呵成 */
export function mutateSave(now: number, fn: (save: RoomSave) => void): RoomSave {
  const save = settle(loadSave(now), now);
  fn(save);
  persistSave(save);
  return save;
}

export function todayStr(now: number): string {
  const d = new Date(now);
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function yesterdayStr(now: number): string {
  return todayStr(now - 24 * 3600 * 1000);
}

// ----------------------------------------------------------- Settlement

/** 衰减（每小时）：饱食 −2 / 心情 −1 / 精力 −1.5；下限 15，离线最多结算 24 小时 */
export const DECAY_PER_HOUR = { satiety: 2, mood: 1, energy: 1.5 };
export const STATUS_FLOOR = 15;
const MAX_OFFLINE_MS = 24 * 3600 * 1000;

export function settle(save: RoomSave, now: number): RoomSave {
  const elapsed = Math.min(Math.max(0, now - save.lastSeen), MAX_OFFLINE_MS);
  const hours = elapsed / 3600000;
  const decay = (v: number, perHour: number) =>
    Math.max(STATUS_FLOOR, Math.round((v - perHour * hours) * 10) / 10);
  return {
    ...save,
    satiety: decay(save.satiety, DECAY_PER_HOUR.satiety),
    mood: decay(save.mood, DECAY_PER_HOUR.mood),
    energy: decay(save.energy, DECAY_PER_HOUR.energy),
    // 时间戳只进不退：访客把系统时间调回去，结算按 0，但不许把 lastSeen 倒退
    lastSeen: Math.max(save.lastSeen, now),
  };
}

/** 离开多久了（给重逢台词用）：按真实流逝算，不受 24h 结算上限影响 */
export function awayMs(save: RoomSave, now: number): number {
  return Math.max(0, now - save.lastSeen);
}

// -------------------------------------------------------------- Economy

export const WELCOME_STARS = 20;
export const CHECKIN_STARS = 10;
export const QUIZ_STARS = 5;

export function claimWelcome(save: RoomSave): boolean {
  if (save.welcomed) return false;
  save.welcomed = true;
  save.stars += WELCOME_STARS;
  return true;
}

export function canCheckin(save: RoomSave, now: number): boolean {
  return save.lastCheckin !== todayStr(now);
}

/** 每日签到：+10 星 +1 点心 +5 亲密度；连签只在展示层用 streak 夸她 */
export function doCheckin(save: RoomSave, now: number): boolean {
  if (!canCheckin(save, now)) return false;
  const today = todayStr(now);
  save.streak = save.lastCheckin === yesterdayStr(now) ? save.streak + 1 : 1;
  save.lastCheckin = today;
  save.stars += CHECKIN_STARS;
  save.snacks += 1;
  save.intimacyXp += 5;
  return true;
}

/**
 * Dash 结算（评审定版）：一局结束即占用一次当日结算名额（不满 150 分也算），
 * 每日最多 3 局；150–299 → 3 星，≥300 → 8 星（总奖，不是叠加）。
 * 返回本局实际得到的星星（名额已满时返回 -1 表示未结算）。
 */
export function settleDash(save: RoomSave, score: number, now: number): number {
  const today = todayStr(now);
  if (save.dash.date !== today) save.dash = { date: today, settled: 0, earned: 0 };
  if (save.dash.settled >= 3) return -1;
  save.dash.settled += 1;
  const gained = score >= 300 ? 8 : score >= 150 ? 3 : 0;
  save.dash.earned += gained;
  save.stars += gained;
  return gained;
}

/** 猜县：每日首次答对 +5 星（带 source 语义，标记独立于 Dash） */
export function claimQuizStar(save: RoomSave, now: number): boolean {
  const today = todayStr(now);
  if (save.quiz.date !== today) save.quiz = { date: today, claimed: false };
  if (save.quiz.claimed) return false;
  save.quiz.claimed = true;
  save.stars += QUIZ_STARS;
  return true;
}

export function buyFurniture(save: RoomSave, id: FurnitureId): boolean {
  const item = FURNITURE[id];
  if (!item || furnitureLevel(save, id) >= 1 || save.stars < item.price) return false;
  save.stars -= item.price;
  save.levels[id] = 1;
  save.display[id] = 1;
  syncOwned(save);
  return true;
}

/** 家具最高等级（Lv1 原木 → Lv2 胡桃 → Lv3 奶油法式 → Lv4 星空限定） */
export const MAX_LEVEL = 4;

/** 逐级升级差价（三步同价；全线升满总消费 270 星，一期定稿） */
export const UPGRADE_COST: Record<FurnitureId, number> = {
  rug: 5,
  plant: 8,
  bookshelf: 10,
  desk: 17,
};

/** 某槽位的真实等级（0 = 未拥有）；站长模式不走这里，用 effectiveLevel */
export function furnitureLevel(save: RoomSave, id: FurnitureId): number {
  return save.levels[id] ?? 0;
}

/** 有效等级：站长模式视为全槽位 Lv4（只读覆盖，不写回存档） */
export function effectiveLevel(save: RoomSave, id: FurnitureId): number {
  return isOwnerMode() ? MAX_LEVEL : furnitureLevel(save, id);
}

/** 当前展示的外观等级（0 = 未拥有）；未单独设置过时跟随最高等级 */
export function displayLevel(save: RoomSave, id: FurnitureId): number {
  const lv = effectiveLevel(save, id);
  if (lv < 1) return 0;
  const d = save.display[id];
  return d === undefined ? lv : Math.min(lv, Math.max(1, d));
}

/** 逐槽位升级一档：只付差价、只换外观；升级后展示自动跟上新等级 */
export function upgradeFurniture(save: RoomSave, id: FurnitureId): boolean {
  const lv = furnitureLevel(save, id);
  if (lv < 1 || lv >= MAX_LEVEL) return false;
  const cost = UPGRADE_COST[id];
  if (save.stars < cost) return false;
  save.stars -= cost;
  save.levels[id] = lv + 1;
  save.display[id] = lv + 1;
  return true;
}

/** 免费切回任意已达等级的外观（等级与展示分离，切换不降级不收费） */
export function setDisplayLevel(save: RoomSave, id: FurnitureId, lv: number): boolean {
  if (lv < 1 || lv > furnitureLevel(save, id)) return false;
  save.display[id] = lv;
  return true;
}

/** 新手装修基金：一次性 +120 星，与欢迎礼分开记；新老存档各可领一次 */
export const FUND_STARS = 120;
export function claimFund(save: RoomSave): boolean {
  if (save.fundClaimed) return false;
  save.fundClaimed = true;
  save.stars += FUND_STARS;
  return true;
}

// 照顾动作（每日次数按本地日期重置）
function rollCare(save: RoomSave, now: number) {
  const today = todayStr(now);
  if (save.care.date !== today) save.care = { date: today, plays: 0, rests: 0 };
}

/** 投喂：消耗 1 点心，饱食 +30，亲密度 +2（恢复量 2026-11-17 按 GPT 玩法评审上调） */
export function feed(save: RoomSave): boolean {
  if (save.snacks <= 0) return false;
  save.snacks -= 1;
  save.satiety = Math.min(100, save.satiety + 30);
  save.intimacyXp += 2;
  return true;
}

/** 陪玩：心情 +20、精力 −5，每日 ≤3 次，亲密度 +2 */
export function playWith(save: RoomSave, now: number): boolean {
  rollCare(save, now);
  if (save.care.plays >= 3) return false;
  save.care.plays += 1;
  save.mood = Math.min(100, save.mood + 20);
  save.energy = Math.max(STATUS_FLOOR, save.energy - 5);
  save.intimacyXp += 2;
  return true;
}

/** 哄她休息：精力 +35，每日 ≤1 次，亲密度 +2 */
export function restHer(save: RoomSave, now: number): boolean {
  rollCare(save, now);
  if (save.care.rests >= 1) return false;
  save.care.rests += 1;
  save.energy = Math.min(100, save.energy + 35);
  save.intimacyXp += 2;
  return true;
}

/** 买点心：12 星 1 个（GPT 玩法评审：给点心一个稳定获取渠道，投喂才舍得用） */
export const SNACK_PRICE = 12;
export function buySnack(save: RoomSave): boolean {
  if (save.stars < SNACK_PRICE) return false;
  save.stars -= SNACK_PRICE;
  save.snacks += 1;
  return true;
}

// ----------------------------------------------------------- 每周小愿望（W5，GPT 评审定版）
// 每周（周一起）抽一个温柔的小约定：周内累计、只记成功动作、无惩罚无倒计时；
// 奖励 15 星 / 点心 ×1 二选一（防星星通胀）。计数纪律：陪玩/投喂只记成功；
// 浇水/进屋按日期去重；家具只记访客主动点触发并完成的互动（自动散步不算）。

export type WishId = "play" | "water" | "furniture" | "visit" | "feed" | "harvest";

export interface WishState {
  week: string; // 本周周一的本地日期
  id: WishId;
  progress: number;
  days: string[]; // water/visit 的已计数日期（去重用）
  done: boolean;
  claimed: boolean;
}

export const WISH_TARGETS: Record<WishId, number> = {
  play: 3,
  water: 4,
  furniture: 3,
  visit: 3,
  feed: 2,
  harvest: 1,
};
export const WISH_REWARD_STARS = 15;

export function weekKeyOf(now: number): string {
  const offset = (new Date(now).getDay() + 6) % 7; // 周一为一周开始
  return todayStr(now - offset * 24 * 3600 * 1000);
}

function gardenHasBloom(): boolean {
  try {
    const raw = localStorage.getItem("muse_garden_v1");
    if (!raw) return false;
    const g = JSON.parse(raw) as { pots?: ({ growthDays: number } | null)[] };
    return (g.pots ?? []).some((p) => p && p.growthDays >= 10);
  } catch {
    return false;
  }
}

/** 本周愿望不存在或已跨周时抽一个新的（愿望池按当前可完成条件过滤，避免抽到做不到的） */
export function ensureWish(save: RoomSave, now: number, rand: number): void {
  const week = weekKeyOf(now);
  if (save.wish && save.wish.week === week) return;
  const pool: WishId[] = ["play", "water", "visit"];
  if (save.owned.some((f) => FURNITURE[f]?.interactive)) pool.push("furniture");
  if (save.snacks >= 1) pool.push("feed");
  if (gardenHasBloom()) pool.push("harvest");
  const id = pool[Math.min(pool.length - 1, Math.floor(rand * pool.length))];
  save.wish = { week, id, progress: 0, days: [], done: false, claimed: false };
}

/** 记一次愿望进度：与本周愿望不符或已完成时不动；water/visit 按日期去重 */
export function applyWishAction(save: RoomSave, kind: WishId, now: number): void {
  const w = save.wish;
  if (!w || w.id !== kind || w.done) return;
  if (kind === "water" || kind === "visit") {
    const today = todayStr(now);
    if (w.days.includes(today)) return;
    w.days.push(today);
    w.progress = w.days.length;
  } else {
    w.progress += 1;
  }
  if (w.progress >= WISH_TARGETS[w.id]) {
    w.progress = WISH_TARGETS[w.id];
    w.done = true;
  }
}

/** 领取愿望奖励（15 星或点心 ×1，二选一，只能领一次） */
export function claimWish(save: RoomSave, choice: "stars" | "snack"): boolean {
  const w = save.wish;
  if (!w || !w.done || w.claimed) return false;
  w.claimed = true;
  if (choice === "stars") save.stars += WISH_REWARD_STARS;
  else save.snacks += 1;
  return true;
}

/** 亲密度等级：累计 xp 门槛（Lv.7 是园丁装里程碑，三期落地） */
export const INTIMACY_THRESHOLDS = [0, 10, 25, 45, 70, 100, 135, 175, 220, 270];
export function intimacyLevel(xp: number): number {
  let lv = 1;
  for (let i = 0; i < INTIMACY_THRESHOLDS.length; i++) {
    if (xp >= INTIMACY_THRESHOLDS[i]) lv = i + 1;
  }
  return lv;
}

/** 有效亲密度等级：站长模式下按满级 Lv.10 生效（只读覆盖，xp 本身不写）——
 *  供台词包/待机动作/主动搭话等按等级解锁的内容与展示层使用；
 *  升级检测仍走 intimacyLevel 本值，避免伪造升级横幅与回忆记录。 */
export function effectiveIntimacyLevel(save: RoomSave): number {
  return isOwnerMode() ? 10 : intimacyLevel(save.intimacyXp);
}

// ------------------------------------------------------- Furniture data

export interface FurnitureDef {
  id: FurnitureId;
  slot: SlotId;
  price: number;
  /** 是否有互动（绿植一期为纯装饰） */
  interactive: boolean;
  /** 资产来源（可追溯）：composite=合体图拆层；independent-base=单体独立生成（仅地毯特例：
      她坐姿遮挡的毯心无法从合体图还原，故按同一设计单独生成单体，人物层仍拆自合体图） */
  assetMode: "composite" | "independent-base";
  /** 互动持续 ms */
  duration: number;
  /** 互动一次的亲密度经验（完成时结算） */
  intimacyXp: number;
  /** 场景里的摆放（百分比坐标，针对 1920×1200 底板构图） */
  place: { cx: number; bottom: number; h: number };
  /** 她互动时的图层组合（同一画布坐标，见 muse-room 资产规范）——这是 Lv1 的图 */
  layers?: { alone: string[]; withHer: string[] };
  /** 高等级外观的图层（按等级键；渲染走 furnitureLayers。二期 Lv2–4 已入册 2026-12-05） */
  layersByLevel?: Partial<Record<number, { alone: string[]; withHer: string[] }>>;
  /** 走到哪个点开始互动（场景百分比坐标：x 中心、feet 落地线） */
  anchor: { x: number; feet: number };
}

const R = "/muse-room";
export const FURNITURE: Record<FurnitureId, FurnitureDef> = {
  rug: {
    id: "rug",
    assetMode: "independent-base",
    slot: "rug",
    price: 20,
    interactive: true,
    duration: 9000,
    intimacyXp: 1,
    place: { cx: 66, bottom: 99.3, h: 37 },
    layers: {
      alone: [`${R}/rug-solo.webp`],
      withHer: [`${R}/rug-solo.webp`, `${R}/rug-char.webp`],
    },
    layersByLevel: {
      2: { alone: [`${R}/rug-solo-lv2.webp`], withHer: [`${R}/rug-solo-lv2.webp`, `${R}/rug-char.webp`] },
      3: { alone: [`${R}/rug-solo-lv3.webp`], withHer: [`${R}/rug-solo-lv3.webp`, `${R}/rug-char.webp`] },
      4: { alone: [`${R}/rug-solo-lv4.webp`], withHer: [`${R}/rug-solo-lv4.webp`, `${R}/rug-char.webp`] },
    },
    anchor: { x: 64.5, feet: 97.9 },
  },
  bookshelf: {
    id: "bookshelf",
    assetMode: "composite",
    slot: "shelf",
    price: 40,
    interactive: true,
    duration: 8000,
    intimacyXp: 1,
    place: { cx: 15.5, bottom: 77.5, h: 43 },
    layers: {
      alone: [`${R}/shelf-back.webp`],
      withHer: [`${R}/shelf-back.webp`, `${R}/shelf-char.webp`],
    },
    layersByLevel: {
      2: { alone: [`${R}/shelf-back-lv2.webp`], withHer: [`${R}/shelf-back-lv2.webp`, `${R}/shelf-char.webp`] },
      3: { alone: [`${R}/shelf-back-lv3.webp`], withHer: [`${R}/shelf-back-lv3.webp`, `${R}/shelf-char.webp`] },
      4: { alone: [`${R}/shelf-back-lv4.webp`], withHer: [`${R}/shelf-back-lv4.webp`, `${R}/shelf-char.webp`] },
    },
    anchor: { x: 22.7, feet: 77.2 },
  },
  desk: {
    id: "desk",
    assetMode: "composite",
    slot: "desk",
    price: 60,
    interactive: true,
    duration: 9000,
    intimacyXp: 1,
    place: { cx: 44, bottom: 84, h: 36 },
    layers: {
      alone: [`${R}/desk-alone.webp`],
      withHer: [`${R}/desk-char.webp`, `${R}/desk-front.webp`],
    },
    // 书桌互动时的人物层（含桌面）按资产架构跨等级/时装共用 desk-char，随等级变的
    // 是前景层（围板/桌腿/杯子）：desk-front-lvN 由该等级 alone 图经 Lv1 前景
    // alpha 掩码提取（掩码对 Lv1 alone 的还原与原 desk-front 逐像素一致）。
    layersByLevel: {
      2: { alone: [`${R}/desk-alone-lv2.webp`], withHer: [`${R}/desk-char.webp`, `${R}/desk-front-lv2.webp`] },
      3: { alone: [`${R}/desk-alone-lv3.webp`], withHer: [`${R}/desk-char.webp`, `${R}/desk-front-lv3.webp`] },
      4: { alone: [`${R}/desk-alone-lv4.webp`], withHer: [`${R}/desk-char.webp`, `${R}/desk-front-lv4.webp`] },
    },
    anchor: { x: 43.8, feet: 81.7 },
  },
  plant: {
    id: "plant",
    assetMode: "composite",
    slot: "corner",
    price: 30,
    interactive: false,
    duration: 0,
    intimacyXp: 0,
    // 摆放（站长 2026-12-15 选定方案C）：书架与书桌之间落地。原位置 cx66.5
    // 正压花架与「室内花园」标签牌、盆底悬空；窗边方案会贴进窗台墙面，均弃。
    place: { cx: 25, bottom: 78.5, h: 29 },
    layers: { alone: [`${R}/plant.webp`], withHer: [`${R}/plant.webp`] },
    layersByLevel: {
      2: { alone: [`${R}/plant-lv2.webp`], withHer: [`${R}/plant-lv2.webp`] },
      3: { alone: [`${R}/plant-lv3.webp`], withHer: [`${R}/plant-lv3.webp`] },
      4: { alone: [`${R}/plant-lv4.webp`], withHer: [`${R}/plant-lv4.webp`] },
    },
    anchor: { x: 25, feet: 78 },
  },
};

export const FURNITURE_ORDER: FurnitureId[] = ["rug", "bookshelf", "desk"];

/** 全部家具槽位（家具城/图鉴的陈列序：一期定稿 rug/plant/shelf/desk） */
export const FURNITURE_SLOTS: FurnitureId[] = ["rug", "plant", "bookshelf", "desk"];

/**
 * 美术回落（数据驱动）：每个槽位声明「已有图的等级」。Lv1–4 四级图已全部
 * 入册（2026-12-05 二期），渲染等级恒等于展示等级；回落机制保留，供未来
 * 新增等级/槽位在图未就位时先行上线。渲染等级 = 不高于展示等级的最高有图
 * 等级；等级/价格/图鉴点亮永远按真实等级走，不受回落影响。
 */
export const FURNITURE_ART_LEVELS: Record<FurnitureId, number[]> = {
  rug: [1, 2, 3, 4],
  plant: [1, 2, 3, 4],
  bookshelf: [1, 2, 3, 4],
  desk: [1, 2, 3, 4],
};

export function artLevelFor(save: RoomSave, id: FurnitureId): number {
  const disp = displayLevel(save, id);
  const arts = FURNITURE_ART_LEVELS[id];
  let best = arts[0] ?? 1;
  for (const a of arts) if (a <= disp && a > best) best = a;
  return best;
}

/** 取某等级的图层组：该等级没单独图时用 Lv1 的 layers（与 ART_LEVELS 声明对应） */
export function furnitureLayers(
  def: FurnitureDef,
  level: number,
): { alone: string[]; withHer: string[] } | undefined {
  return def.layersByLevel?.[level] ?? def.layers;
}

// ------------------------------------------- 分时装互动人物层（2026-11-16 补齐）
// 其他时装的互动图：以默认装合体图为底只换装、只拆人物层，家具层与默认装共用
// 同一批文件——家具的外观与位置不随时装改变。文件：/muse-room/<时装>/<stem>-char.webp。
const CHAR_STEM: Partial<Record<FurnitureId, string>> = {
  rug: "rug",
  bookshelf: "shelf",
  desk: "desk",
};
const OUTFITS_WITH_ROOM_CHAR: ReadonlySet<string> = new Set([
  "sport",
  "school",
  "hakama",
  "travel",
  "gardener",
]);

/** 这套时装有没有这件家具的互动人物层（默认装用 FURNITURE 自带图层，恒有） */
export function hasRoomCharLayer(outfit: OutfitId, fid: FurnitureId): boolean {
  if (outfit === "default") return true;
  return OUTFITS_WITH_ROOM_CHAR.has(outfit) && CHAR_STEM[fid] !== undefined;
}

/** 她互动时的图层组：默认组合里以 -char.webp 结尾的就是人物层，按时装替换它，
    其余条目（家具层）原样共用——家具不动。layers 缺省取 Lv1 图层组，
    高等级外观由调用方先 furnitureLayers(artLevel) 解析后传入。 */
export function roomWithHerLayers(
  def: FurnitureDef,
  outfit: OutfitId,
  layers?: { alone: string[]; withHer: string[] },
): string[] {
  const base = (layers ?? def.layers)?.withHer ?? [];
  if (outfit === "default" || !OUTFITS_WITH_ROOM_CHAR.has(outfit)) return base;
  const stem = CHAR_STEM[def.id];
  if (!stem) return base;
  const charPath = `${R}/${outfit}/${stem}-char.webp`;
  return base.map((p) => (p.endsWith("-char.webp") ? charPath : p));
}

// ------------------------------------------------------------- Activity

export type Activity = "idle" | "walk" | "interact" | "rest";

export type ActivityEvent =
  | { type: "timeout" }
  | { type: "arrived" }
  | { type: "finished" }
  | { type: "visitorTap"; furniture: FurnitureId | null }
  | { type: "careRest" };

/** 单一活动状态机（评审 P1）：转移规则集中在这里，组件只执行 */
export function transitionActivity(current: Activity, ev: ActivityEvent): Activity {
  switch (current) {
    case "idle":
      if (ev.type === "timeout") return "walk";
      if (ev.type === "visitorTap" && ev.furniture) return "walk";
      if (ev.type === "careRest") return "rest";
      return "idle";
    case "walk":
      if (ev.type === "arrived") return "interact";
      if (ev.type === "visitorTap") return "walk"; // 改道去新目标（组件更新目标点）
      return "walk";
    case "interact":
      if (ev.type === "finished") return "idle";
      if (ev.type === "visitorTap") return ev.furniture ? "walk" : "idle"; // 访客点别处：打断
      return "interact";
    case "rest":
      if (ev.type === "finished") return "idle";
      if (ev.type === "visitorTap") return "idle"; // 休息可被访客唤醒
      return "rest";
  }
}

/** 自动行为选择：精力太低优先去地毯休息；否则在已拥有的互动家具里挑一个 */
export function pickAutoTarget(
  save: RoomSave,
  rand: number,
): { furniture: FurnitureId | null; rest: boolean } {
  const ownedInteractive = FURNITURE_ORDER.filter(
    (id) => FURNITURE[id].interactive && save.owned.includes(id),
  );
  if (save.energy < 30 && save.owned.includes("rug")) {
    return { furniture: "rug", rest: true };
  }
  if (ownedInteractive.length === 0) return { furniture: null, rest: false };
  // 饱食太低时少出门活动，多数时间留在原地发呆（组件侧用 furniture=null 表示原地）
  if (save.satiety < 25 && rand < 0.5) return { furniture: null, rest: false };
  const idx = Math.min(ownedInteractive.length - 1, Math.floor(rand * ownedInteractive.length));
  return { furniture: ownedInteractive[idx], rest: false };
}

// ------------------------------------------------------------ Discovery

export type TimePeriod = "morning" | "day" | "evening" | "night";

export function timePeriodOf(d: Date): TimePeriod {
  const h = d.getHours();
  if (h >= 5 && h < 11) return "morning";
  if (h >= 11 && h < 17) return "day";
  if (h >= 17 && h < 21) return "evening";
  return "night";
}

export interface DiscoveryDef {
  id: string;
  when?: {
    furniture?: FurnitureId[];
    moodMin?: number;
    moodMax?: number;
    satietyMax?: number;
    intimacyMin?: number;
    periods?: TimePeriod[];
  };
}

/** 每日小发现的事件表（文案在 messages 的 Room.discovery.<id>，这里只放条件） */
export const DISCOVERIES: DiscoveryDef[] = [
  { id: "general1" },
  { id: "general2" },
  { id: "general3" },
  { id: "general4" },
  { id: "shelf1", when: { furniture: ["bookshelf"] } },
  { id: "desk1", when: { furniture: ["desk"] } },
  { id: "rug1", when: { furniture: ["rug"] } },
  { id: "plant1", when: { furniture: ["plant"] } },
  { id: "hungry1", when: { satietyMax: 35 } },
  { id: "happy1", when: { moodMin: 75 } },
  { id: "close1", when: { intimacyMin: 3 } },
  { id: "close2", when: { intimacyMin: 5 } },
  // Lv8 起的小发现：她开始分享小秘密（W3，文案经 GPT 评审）
  { id: "secret1", when: { intimacyMin: 8 } },
  { id: "secret2", when: { intimacyMin: 8 } },
  { id: "secret3", when: { intimacyMin: 8 } },
  { id: "secret4", when: { intimacyMin: 8 } },
  { id: "secret5", when: { intimacyMin: 8 } },
  { id: "secret6", when: { intimacyMin: 10 } },
];

function discoveryMatches(def: DiscoveryDef, save: RoomSave, period: TimePeriod): boolean {
  const w = def.when;
  if (!w) return true;
  if (w.furniture && !w.furniture.every((f) => save.owned.includes(f))) return false;
  if (w.moodMin !== undefined && save.mood < w.moodMin) return false;
  if (w.moodMax !== undefined && save.mood > w.moodMax) return false;
  if (w.satietyMax !== undefined && save.satiety > w.satietyMax) return false;
  if (w.intimacyMin !== undefined && intimacyLevel(save.intimacyXp) < w.intimacyMin) return false;
  if (w.periods && !w.periods.includes(period)) return false;
  return true;
}

/** 今日小发现：每天定一条存下来，刷新不变（评审定版） */
export function pickDiscovery(save: RoomSave, now: number, rand: number): string | null {
  const today = todayStr(now);
  if (save.discovery.date === today) return save.discovery.id;
  const period = timePeriodOf(new Date(now));
  const pool = DISCOVERIES.filter((d) => discoveryMatches(d, save, period));
  if (pool.length === 0) return null;
  const picked = pool[Math.min(pool.length - 1, Math.floor(rand * pool.length))];
  save.discovery = { date: today, id: picked.id };
  save.intimacyXp += 1;
  return picked.id;
}
