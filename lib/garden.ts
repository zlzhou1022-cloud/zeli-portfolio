// 室内花园（小屋二期，站长 2026-11-16 定版，机制经 ChatGPT 评审）：
// 房间角落的花架点进独立花园页；种花靠「浇水日」推进生长，不靠日历躺长；
// 漏浇只暂停、永不枯死；开花可收获（+6★、进图鉴、腾出花盆）或永久观赏。
// 状态存访客浏览器 localStorage（独立 key），星星走小屋的钱包（lib/room）。
// 累计收获里程碑：5 朵 → 花盆 4 个；6 朵 → 园丁装解锁（lib/outfit 读取）；12 朵 → 花盆 5 个。
// 2026-12-05 改造：种子改到种子商店页购买（/games/garden/shop）、植物图鉴并入
// /collection；定价分梯度 + 稀有度（雏菊 4 普通 / 三色堇 6 优良 / 郁金香 9 珍稀 /
// 山茶花 13 限定珍藏 / 圣诞树 18 限定珍藏），购买窗口（JST）：山茶花 10–12 月
// （站长 2026-12-05 裁定：山茶实际花期在秋到初冬）、圣诞树 11 月–次年 1 月。

import { applyWishAction, ensureWish, mutateSave, todayStr } from "@/lib/room";
import { notifyProgress } from "@/lib/outfit";
import { isOwnerMode } from "@/lib/owner";
import { jstMonth, monthInWindow } from "@/lib/jst";

export const GARDEN_KEY = "muse_garden_v1";

export type SpeciesId = "tulip" | "daisy" | "pansy" | "sasanqua" | "christmas";

export interface Plant {
  species: SpeciesId;
  growthDays: number; // 有效浇水日累计（浇水才推进）
  lastWatered: string | null; // 本地日期 yyyy-mm-dd
  plantedDay: string;
}

export interface GardenSave {
  version: 1;
  pots: (Plant | null)[];
  seeds: Record<SpeciesId, number>;
  gifted: boolean;
  album: Partial<Record<SpeciesId, { first: string; count: number }>>;
  totalHarvests: number;
}

// 展示顺序：按种子价升序，圣诞树按站长要求排在山茶花之后（冬季限定双星）
export const SPECIES_ORDER: SpeciesId[] = ["daisy", "pansy", "tulip", "sasanqua", "christmas"];

// 稀有度（2026-12-05 定价改版，方案经 ChatGPT 评审、按站内星星产出核定）：
// 档位名走 Garden.rarityNames 三语文案；配色口径固定在此（商店与图鉴共用）：
// 普通=灰 / 优良=绿 / 珍稀=蓝 / 限定珍藏=紫金
export type RarityId = "common" | "fine" | "rare" | "limited";

export const RARITY_BADGE_CLASS: Record<RarityId, string> = {
  common: "bg-stone-200/80 dark:bg-stone-700/60 text-stone-500 dark:text-stone-300",
  fine: "bg-emerald-100 dark:bg-emerald-900/50 text-emerald-600 dark:text-emerald-300",
  rare: "bg-sky-100 dark:bg-sky-900/50 text-sky-600 dark:text-sky-300",
  limited: "bg-purple-100 dark:bg-purple-900/50 text-purple-600 dark:text-purple-300 ring-1 ring-amber-400/70",
};

export interface SpeciesDef {
  price: number;
  rarity: RarityId;
  /** 购买窗口（JST 月份，含界，可跨年）；null = 常驻可买 */
  season: { start: number; end: number } | null;
  /** 阶段图是否已入册；未入册的物种只立数据与图鉴格，不售卖、不渲染图 */
  artReady: boolean;
  scale: number[];
  aspect: number[];
}

// scale = 该阶段图高 / 盆高（本地实测）：渲染时盆高恒定，图高 = 盆高 × scale
// aspect = 该阶段图宽 / 图高（本地实测）：渲染定位必须用真实宽高比——
// 曾用「约 1」近似算按钮左偏移，阶段越高图越窄、花盆中心越往左漂（站长 2026-11-19 报的「移位」），已改实测值
export const SPECIES: Record<SpeciesId, SpeciesDef> = {
  daisy: { price: 4, rarity: "common", season: null, artReady: true, scale: [1.054, 1.313, 2.262, 2.168, 2.253], aspect: [1.0, 0.811, 0.694, 0.485, 0.476] },
  pansy: { price: 6, rarity: "fine", season: null, artReady: true, scale: [1.052, 1.217, 1.707, 1.881, 2.048], aspect: [1.007, 0.873, 0.802, 0.726, 0.687] },
  tulip: { price: 9, rarity: "rare", season: null, artReady: true, scale: [2.618, 2.618, 2.618, 2.618, 2.618], aspect: [0.591, 0.591, 0.591, 0.591, 0.591] },
  // 季节限定槽位：原菊花，站长 2026-11-19 定「菊花不吉利」换 11 月应季的山茶花（サザンカ）。
  // 2026-12-05 起与圣诞树同走冬季窗口（11 月 1 日–1 月 31 日 JST）限时售卖，此前是只挂牌不限购。
  sasanqua: { price: 13, rarity: "limited", season: { start: 10, end: 12 }, artReady: true, scale: [1.101, 1.296, 2.061, 2.162, 2.178], aspect: [1.013, 0.841, 0.607, 0.557, 0.577] },
  // 圣诞树（2026-12-05 新增）：冬季限定第二弹，排山茶花之后。美术未定稿入册前
  // artReady=false——数据、价格、图鉴格先立，种子不售卖、图不渲染；定稿图入册时
  // 把 artReady 翻 true 并按实测重校 scale/aspect（下面是暂借山茶花的占位值）。
  christmas: { price: 18, rarity: "limited", season: { start: 11, end: 1 }, artReady: false, scale: [1.101, 1.296, 2.061, 2.162, 2.178], aspect: [1.013, 0.841, 0.607, 0.557, 0.577] },
};

/** 是否季节限定物种（有购买窗口） */
export function isSeasonal(sp: SpeciesId): boolean {
  return SPECIES[sp].season !== null;
}

/** 当前（JST）是否在该物种的购买窗口内；常驻物种恒为 true */
export function speciesOnSale(sp: SpeciesId, now: number): boolean {
  const season = SPECIES[sp].season;
  if (!season) return true;
  return monthInWindow(jstMonth(now), season.start, season.end);
}

export const BLOOM_DAYS = 10;
export const HARVEST_STARS = 6;
export const GARDENER_HARVESTS = 6;
// 收获里程碑奖励（GPT 评审 2026-11-17 采纳）：累计收获跨过门槛时一次性加星
export const HARVEST_MILESTONES: Record<number, number> = { 3: 10, 12: 20 };

export function stageOf(p: Plant): number {
  const g = p.growthDays;
  return g >= BLOOM_DAYS ? 4 : g >= 6 ? 3 : g >= 3 ? 2 : g >= 1 ? 1 : 0;
}

export function stageSrc(species: SpeciesId, stage: number): string {
  return `/muse-garden/${species}-${stage}.webp`;
}

export function potCount(totalHarvests: number): number {
  return 3 + (totalHarvests >= 5 ? 1 : 0) + (totalHarvests >= 12 ? 1 : 0);
}

export function gardenerUnlocked(g: GardenSave): boolean {
  return g.totalHarvests >= GARDENER_HARVESTS;
}

export function defaultGarden(): GardenSave {
  return {
    version: 1,
    pots: [null, null, null],
    seeds: { tulip: 0, daisy: 0, pansy: 0, sasanqua: 0, christmas: 0 },
    gifted: false,
    album: {},
    totalHarvests: 0,
  };
}

export function loadGarden(): GardenSave {
  const base = defaultGarden();
  try {
    const raw = localStorage.getItem(GARDEN_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as GardenSave;
    if (parsed.version !== 1) return base;
    // 菊花下线迁移（2026-11-19）：旧存档的 chrys 种子/盆栽/图鉴改名 sasanqua，不丢进度
    const legacy = parsed as unknown as {
      seeds?: Record<string, number>;
      pots?: ({ species: string } | null)[];
      album?: Record<string, unknown>;
    };
    if (legacy.seeds && typeof legacy.seeds.chrys === "number") {
      legacy.seeds.sasanqua = (legacy.seeds.sasanqua ?? 0) + legacy.seeds.chrys;
      delete legacy.seeds.chrys;
    }
    if (Array.isArray(legacy.pots)) {
      for (const pot of legacy.pots) if (pot && pot.species === "chrys") pot.species = "sasanqua";
    }
    if (legacy.album && legacy.album.chrys) {
      legacy.album.sasanqua = legacy.album.chrys;
      delete legacy.album.chrys;
    }
    const merged: GardenSave = {
      ...base,
      ...parsed,
      seeds: { ...base.seeds, ...(parsed.seeds ?? {}) },
      album: parsed.album ?? {},
    };
    // 花盆数随里程碑增长：补齐新增的空盆
    const want = potCount(merged.totalHarvests);
    while (merged.pots.length < want) merged.pots.push(null);
    return merged;
  } catch {
    return base;
  }
}

export function persistGarden(g: GardenSave) {
  try {
    localStorage.setItem(GARDEN_KEY, JSON.stringify(g));
  } catch {
    /* 存储不可用时静默（隐私模式等） */
  }
}

export function mutateGarden(fn: (g: GardenSave) => void): GardenSave {
  const g = loadGarden();
  fn(g);
  persistGarden(g);
  return g;
}

// 首次进花园的赠礼：三种常驻种子各 1 颗（评审定的首体验）
export function claimGift(g: GardenSave): boolean {
  if (g.gifted) return false;
  g.gifted = true;
  g.seeds.tulip += 1;
  g.seeds.daisy += 1;
  g.seeds.pansy += 1;
  return true;
}

export function buySeed(species: SpeciesId): boolean {
  // 美术未入册的物种一律不售卖（图鉴格先立着，图齐翻 artReady 后自动开售）
  if (!SPECIES[species].artReady) return false;
  // 季节窗口外不售卖；站长模式可越过窗口（测试用），与浇水越限同口径
  if (!isOwnerMode() && !speciesOnSale(species, Date.now())) return false;
  // 站长模式：种子免费（花园是状态型玩法，买入即真实入包，与小屋的只读解锁覆盖不同）
  if (isOwnerMode()) {
    mutateGarden((g) => {
      g.seeds[species] += 1;
    });
    return true;
  }
  const price = SPECIES[species].price;
  let paid = false;
  mutateSave(Date.now(), (s) => {
    if (s.stars >= price) {
      s.stars -= price;
      paid = true;
    }
  });
  if (!paid) return false;
  mutateGarden((g) => {
    g.seeds[species] += 1;
  });
  return true;
}

export function plantSeed(idx: number, species: SpeciesId, now: number): boolean {
  let ok = false;
  mutateGarden((g) => {
    if (g.pots[idx] || g.seeds[species] <= 0) return;
    g.seeds[species] -= 1;
    g.pots[idx] = { species, growthDays: 0, lastWatered: null, plantedDay: todayStr(now) };
    ok = true;
  });
  return ok;
}

export type WaterResult = "grew" | "bloomed" | "already" | "done" | "empty";

export function water(idx: number, now: number): WaterResult {
  let res = "empty" as WaterResult;
  mutateGarden((g) => {
    const p = g.pots[idx];
    if (!p) return;
    if (stageOf(p) >= 4) {
      res = "done";
      return;
    }
    const today = todayStr(now);
    // 站长模式：解除每日一次限制，连浇连长（测试生长阶段用；进度真实保留）
    if (p.lastWatered === today && !isOwnerMode()) {
      res = "already";
      return;
    }
    p.lastWatered = today;
    p.growthDays += 1;
    res = stageOf(p) >= 4 ? "bloomed" : "grew";
  });
  if (res === "grew" || res === "bloomed") {
    // 周愿望（W5）：有效浇水按天计数（跨页走小屋存档）
    mutateSave(now, (s) => {
      ensureWish(s, now, Math.random());
      applyWishAction(s, "water", now);
    });
  }
  return res;
}

// 一键浇水（GPT 评审 2026-11-17 采纳）：所有未开花、今天还没浇过的盆一起推进一天
export function waterAll(now: number): { watered: number; bloomed: number } {
  let watered = 0;
  let bloomed = 0;
  mutateGarden((g) => {
    const today = todayStr(now);
    for (const p of g.pots) {
      if (!p || stageOf(p) >= 4 || (p.lastWatered === today && !isOwnerMode())) continue;
      p.lastWatered = today;
      p.growthDays += 1;
      watered += 1;
      if (stageOf(p) >= 4) bloomed += 1;
    }
  });
  if (watered > 0) {
    mutateSave(now, (s) => {
      ensureWish(s, now, Math.random());
      applyWishAction(s, "water", now);
    });
  }
  return { watered, bloomed };
}

// 收获成功返回 { bonus }（bonus = 本次跨过的里程碑奖励星数，没有为 0）；失败返回 null
export function harvest(idx: number, now: number): { bonus: number } | null {
  let ok = false;
  let bonus = 0;
  mutateGarden((g) => {
    const p = g.pots[idx];
    if (!p || stageOf(p) < 4) return;
    const rec = g.album[p.species];
    if (rec) rec.count += 1;
    else g.album[p.species] = { first: todayStr(now), count: 1 };
    const prev = g.totalHarvests;
    g.totalHarvests += 1;
    for (const [threshold, stars] of Object.entries(HARVEST_MILESTONES)) {
      if (prev < Number(threshold) && g.totalHarvests >= Number(threshold)) bonus += stars;
    }
    g.pots[idx] = null;
    const want = potCount(g.totalHarvests);
    while (g.pots.length < want) g.pots.push(null);
    ok = true;
  });
  if (!ok) return null;
  mutateSave(now, (s) => {
    s.stars += HARVEST_STARS + bonus;
    ensureWish(s, now, Math.random());
    applyWishAction(s, "harvest", now);
  });
  notifyProgress(); // 园丁装解锁庆祝走时装库的既有通道
  return { bonus };
}
