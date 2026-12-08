// 慕斯时装库（站长 2026-11-14 需求，解锁条件同日改版定版）：
// 套装靠成就解锁，全部状态存访客浏览器 localStorage（与集章/最高分同机制），
// 无账号、无后端。解锁不单独存，每次现算：
// - 默认装：进站即拥有
// - 运动装：「慕斯向前冲」单局最高分（ling_game_best）≥ 300
// - 学生制服：猜县游戏答对过 ≥1 个县（muse_quiz_correct 标记，或已有 ≥1 枚章）
// - 和风袴装：在留言板成功留言一次（muse_guestbook_posted 标记）
// - 旅行装：相册里有照片的县全部答对盖章（站长 2026-11-14 晚改版，原为 47/47；
//   目标县由 lib/travel-data 现算，新游记上架后自动增加）
// - 园丁装：室内花园累计收获 ≥6 朵花（站长 2026-11-16 改绑花园机制，原方案为亲密度 Lv.7；
//   读 muse_garden_v1 的 totalHarvests 现算）
// - 圣诞装（季节装，2026-12-05 新增）：每年 11 月 1 日–次年 1 月 31 日（JST）自动
//   解锁、人人可穿；2 月 1 日起重新锁定。不进 OUTFIT_ORDER（不计图鉴完成度、
//   不弹解锁 toast），走 SEASONAL_OUTFITS 单列；美术入册（进 OUTFIT_READY）前
//   visibleOutfits 不含它，任何页面都不渲染。季节外正穿着时 getCurrentOutfit
//   只回落展示为默认装、不改存档，回到季节内自动恢复显示。
// 当前穿着存 muse_outfit；失效（未解锁/数据被清）时自动回落默认装。
// 姿势图按套装分目录：默认装在 /muse-pet/ 根下，其余在 /muse-pet/<套装>/
// 同名文件。某套图还没做完时 OUTFIT_READY 不含它——面板里显示「准备中」，
// 即使已解锁也不能选（避免选了个空壳）。图齐一套、READY 加一套。

import { getAllTrips } from "./travel-data";
import { isOwnerMode } from "./owner";
import { jstMonth, monthInWindow } from "./jst";

export type OutfitId = "default" | "sport" | "school" | "hakama" | "travel" | "gardener" | "christmas";

export type PoseName =
  | "look"
  | "book"
  | "letter"
  | "smell"
  | "wave"
  | "wink"
  | "stareyes"
  | "scratch"
  | "sorry"
  | "present"
  | "lifted"
  | "doze"
  | "peekSide"
  | "peekSideR"
  | "peekBottom"
  | "runLeft"
  | "runRight";

export const POSE_FILES: Record<PoseName, string> = {
  look: "look.webp",
  book: "book.webp",
  letter: "letter.webp",
  smell: "smell.webp",
  wave: "wave.webp",
  wink: "wink.webp",
  stareyes: "stareyes.webp",
  scratch: "scratch.webp",
  sorry: "sorry.webp",
  present: "present.webp",
  lifted: "lifted.webp",
  doze: "doze.webp",
  peekSide: "peek-side.webp",
  peekSideR: "peek-side-r.webp",
  peekBottom: "peek-bottom.webp",
  runLeft: "run-left.webp",
  runRight: "run-right.webp",
};

export const OUTFIT_ORDER: OutfitId[] = ["default", "sport", "school", "hakama", "travel", "gardener"];

// 季节装单列：靠季节窗口解锁，不计成就、不计图鉴完成度分母
export const SEASONAL_OUTFITS: OutfitId[] = ["christmas"];

/** 全部已知套装（存档合法性校验用） */
export const ALL_OUTFITS: OutfitId[] = [...OUTFIT_ORDER, ...SEASONAL_OUTFITS];

/** 圣诞装开放窗口（JST）：11 月 1 日 – 次年 1 月 31 日 */
export const CHRISTMAS_SEASON = { start: 11, end: 1 };

export function inChristmasSeason(now: number): boolean {
  return monthInWindow(jstMonth(now), CHRISTMAS_SEASON.start, CHRISTMAS_SEASON.end);
}

/** 页面上实际列出的套装：常驻套装 + 美术已入册的季节装（未入册的季节装不露面） */
export function visibleOutfits(): OutfitId[] {
  return [...OUTFIT_ORDER, ...SEASONAL_OUTFITS.filter((id) => OUTFIT_READY.includes(id))];
}

// 已备齐全套姿势图、可以真正穿上的套装（六套已全齐，2026-11-16 园丁装补齐；
// 圣诞装美术 2026-12-05 定稿入册，季节系统随之生效）
export const OUTFIT_READY: OutfitId[] = ["default", "sport", "school", "hakama", "travel", "gardener", "christmas"];

const OUTFIT_KEY = "muse_outfit";
const BEST_KEY = "ling_game_best";
const STAMPS_KEY = "muse_stamps";
const QUIZ_CORRECT_KEY = "muse_quiz_correct";
const GUESTBOOK_KEY = "muse_guestbook_posted";
// 园丁装读花园存档的累计收获数（key 与 lib/garden.ts 的 GARDEN_KEY 相同；
// garden.ts 反向 import 本文件的 notifyProgress，这里不能 import garden.ts 防循环）
const GARDEN_KEY = "muse_garden_v1";
export const GARDENER_UNLOCK_HARVESTS = 6;
const TOASTED_PREFIX = "muse_toasted_";

export const SPORT_UNLOCK_SCORE = 300;

/** 相册里有照片的县（旅行装的解锁目标集）：由游记数据现算，新游记自动加入 */
export function photoPrefectures(): string[] {
  const set = new Set<string>();
  for (const trip of getAllTrips()) for (const photo of trip.photos) set.add(photo.prefecture);
  return [...set];
}

export function poseSrc(outfit: OutfitId, pose: PoseName): string {
  const file = POSE_FILES[pose];
  const base = outfit === "default" ? `/muse-pet/${file}` : `/muse-pet/${outfit}/${file}`;
  // 圣诞 lifted 2026-12-08 换图（拎后领版）：URL 不变时浏览器/CDN 可能继续
  // 发旧图缓存，给该图单独加版本号破缓存（站内 ?v= 先例同 travel-data）。
  if (outfit === "christmas" && pose === "lifted") return `${base}?v=20261208`;
  return base;
}

function readStamps(): string[] {
  try {
    const raw = localStorage.getItem(STAMPS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function readBest(): number {
  try {
    return Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;
  } catch {
    return 0;
  }
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function readGardenHarvests(): number {
  try {
    const raw = localStorage.getItem(GARDEN_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") {
      const n = (parsed as { totalHarvests?: unknown }).totalHarvests;
      return typeof n === "number" && Number.isFinite(n) ? n : 0;
    }
  } catch {
    /* 读不到按 0 算 */
  }
  return 0;
}

export interface OutfitProgress {
  /** 当前进度数值（分数/章数），无进度概念的套装为 null */
  value: number | null;
  /** 解锁所需数值 */
  target: number | null;
}

/** 每套的解锁判定 + 进度（判定逻辑的唯一出处，面板/提示都读这里）。
 *  站长模式开启时全部放行（只改判定结果，进度数值仍按真实存档显示）。 */
export function outfitStatus(id: OutfitId): { unlocked: boolean; progress: OutfitProgress } {
  const base = outfitStatusBase(id);
  return isOwnerMode() ? { unlocked: true, progress: base.progress } : base;
}

function outfitStatusBase(id: OutfitId): { unlocked: boolean; progress: OutfitProgress } {
  if (typeof window === "undefined") return { unlocked: id === "default", progress: { value: null, target: null } };
  switch (id) {
    case "default":
      return { unlocked: true, progress: { value: null, target: null } };
    case "sport": {
      const best = readBest();
      return { unlocked: best >= SPORT_UNLOCK_SCORE, progress: { value: best, target: SPORT_UNLOCK_SCORE } };
    }
    case "school": {
      const stamps = readStamps().length;
      return {
        unlocked: stamps >= 1 || readFlag(QUIZ_CORRECT_KEY),
        progress: { value: Math.min(stamps, 1), target: 1 },
      };
    }
    case "hakama":
      return { unlocked: readFlag(GUESTBOOK_KEY), progress: { value: null, target: null } };
    case "travel": {
      const targets = photoPrefectures();
      const stamped = new Set(readStamps());
      const value = targets.filter((p) => stamped.has(p)).length;
      return { unlocked: targets.length > 0 && value >= targets.length, progress: { value, target: targets.length } };
    }
    case "gardener": {
      const harvests = readGardenHarvests();
      return {
        unlocked: harvests >= GARDENER_UNLOCK_HARVESTS,
        progress: { value: Math.min(harvests, GARDENER_UNLOCK_HARVESTS), target: GARDENER_UNLOCK_HARVESTS },
      };
    }
    case "christmas":
      // 季节装：窗口内（JST 11 月–1 月）自动解锁，无进度概念
      return { unlocked: inChristmasSeason(Date.now()), progress: { value: null, target: null } };
  }
}

export function getUnlockedOutfits(): OutfitId[] {
  return OUTFIT_ORDER.filter((id) => outfitStatus(id).unlocked);
}

/** 当前穿着：存的选择仍有效（已解锁且图已备齐）才算数，否则回落默认装。
 *  注意回落只是展示口径——不写回存档：季节外正穿圣诞装时显示默认装，
 *  回到季节内（且图已备齐）自动恢复显示存档里的圣诞装。 */
export function getCurrentOutfit(): OutfitId {
  if (typeof window === "undefined") return "default";
  try {
    const saved = localStorage.getItem(OUTFIT_KEY) as OutfitId | null;
    if (saved && ALL_OUTFITS.includes(saved) && OUTFIT_READY.includes(saved) && outfitStatus(saved).unlocked) {
      return saved;
    }
  } catch {
    /* 读不到就默认装 */
  }
  return "default";
}

export function setCurrentOutfit(id: OutfitId) {
  try {
    localStorage.setItem(OUTFIT_KEY, id);
  } catch {
    /* 存不下就算了 */
  }
  window.dispatchEvent(new CustomEvent("muse:outfit-changed"));
}

/** 猜县第一次答对时由猜县组件调用 */
export function markQuizCorrect() {
  try {
    localStorage.setItem(QUIZ_CORRECT_KEY, "1");
  } catch {
    /* 存不下就算了 */
  }
  notifyProgress();
}

/** 留言板留言成功时由留言板组件调用 */
export function markGuestbookPosted() {
  try {
    localStorage.setItem(GUESTBOOK_KEY, "1");
  } catch {
    /* 存不下就算了 */
  }
  notifyProgress();
}

/** 成就数据有变化时通知桌宠检查新解锁（解锁提示） */
export function notifyProgress() {
  window.dispatchEvent(new CustomEvent("muse:progress"));
}

const OUTFIT_CHANGED_EVENT = "muse:outfit-changed";
const PROGRESS_EVENT = "muse:progress";
export { OUTFIT_CHANGED_EVENT, PROGRESS_EVENT };

/** 解锁提示只弹一次：弹过记标记 */
export function wasToasted(id: OutfitId): boolean {
  return readFlag(TOASTED_PREFIX + id);
}

export function markToasted(id: OutfitId) {
  try {
    localStorage.setItem(TOASTED_PREFIX + id, "1");
  } catch {
    /* 存不下就算了 */
  }
}

/**
 * 拖动态的放大倍数（按身体占图高比例逐套校准）：默认装 lifted 图里兜帽被
 * 拉成一束、身体只占约 70%，故 1.43；其余套装被提溜图身体基本满图，先记
 * 1.0，实图出来后再按实测调。
 * 2026-12-05 全套尺寸审计复核（六套既有装）：以头部宽度为准绳复测，
 * default 1.43 与实测 1.44 吻合；school 头部口径 1.04、身体口径 1.06，
 * 原 1.09 偏大，改 1.05；其余各套与实测偏差均在 ±3% 内，不动。
 */
export const OUTFIT_LIFT_SCALE: Record<OutfitId, number> = {
  default: 1.43,
  sport: 1.0,
  school: 1.05,
  hakama: 1.07,
  travel: 1.05,
  gardener: 1.2,
  christmas: 0.93, // 2026-12-08 拎后领版 lifted 的渲染层复校准（Zhou 实机反馈
  // 1.0 时「头大了一大圈、整个人都大了一大圈」）：组件按图高定尺寸（h-full），
  // 文件头高相等 ≠ 渲染大小相等——新图是 445 宽的宽幅画法，头部视觉量（发顶→
  // 下巴带内 alpha 面积）是站立图的 1.50 倍、脸宽 1.42 倍。曾试 0.85（观感优先：
  // 头部量感 +8%、头高 −9%），Zhou 实机看后改选头高对齐口径，定 0.93——该值下
  // 渲染头高与站立图对齐（前一轮量测已验证），头部量感与脸宽的宽幅残差接受。
  // 量测记录见 muse-outfits/christmas-lifted-redo/landed-v2-note.md。旧图 1.58
  // 是给帽锥版的身高补偿（553/350），不再适用。
};

/**
 * 停靠探头图的逐套显示倍率（2026-12-05 全套尺寸审计）：探头图是特写构图，
 * 每套头部占图比例不同，而停靠渲染用的是全站统一基准尺寸（侧图高 124、
 * 底图宽 100，早年只按默认装目测对过），换上其他套装时脑袋会忽大忽小
 * （站长 2026-12-05 指出默认装底探头脑袋明显偏小，实测 −17%）。
 * 本表按「显示头部宽度与本站立图一致」逐套实测校准：side 乘在侧探头
 * 显示高上，bottom 乘在底探头显示宽上。图本身不动，只改展示层。
 * 例外（2026-12-05 晚站长真机复核）：default.side 的头宽口径失真——默认装
 * 站立图兜帽+耳机剪影异常宽，而侧探头是高度驱动渲染，头宽对齐会把整图
 * 放大过头（实测头高 +42%、脸高 +34%，站长肉眼判「明显比站着大」）。
 * default.side 已改按头高/脸高口径重校准（应然 0.89/0.94，取 0.91：
 * 头高 +2.5%、脸高 −3.6%）；default.bottom 复核无问题（头宽 −0.0%、
 * 眼距 +1.4%、眼宽 −2.8%），维持 1.21 不动。
 * 追加复核（2026-12-05 晚，站长真机反馈两处）：sport.side 与 default.side
 * 同病——侧探头是倾斜特写、头高/头宽比与站立图不同，头宽口径 1.13 下
 * 实测头高 +52%、脸高 +67%，站长判「太大」；改按头高/脸高口径重校准
 * （应然 0.74/0.68，两口径不可兼得，取 0.72：头高 −3.0%，脸高 +6.3%
 * 残差来自倾斜特写的几何，与 default 眼距残差同类）。christmas.bottom
 * 此前是 1.0 占位、从未校准：图虽已在源文件层校准过，但底探头按宽 100
 * 渲染，圣诞站立头宽显示 74.1 而底图头宽仅 47.7/s，实测 −35.7%，站长
 * 判「太小」；按头宽主导口径校准（应然 1.56，眼距交叉核对应然 1.47，
 * 取 1.51：头宽 −2.9%、眼距 +2.8%）。详见
 * muse-outfits/size-audit-2026-12-05-peek-sport-christmas.md。
 * 四套补复核（2026-12-06，站长批准一并复核）：school / hakama / travel /
 * gardener 的 side 此前仍是头宽口径值，按头高/脸高口径逐套复测后全部
 * 偏大（现值下头高实测 +25% / +23% / +36% / +22%），同法重校准：
 * school 1.04→0.81（应然 0.83/0.75，头高 −2.7%，脸高 +7.8% 残差）、
 * hakama 1.04→0.84（应然 0.85/0.83，头高 −1.0%、脸高 +1.3%）、
 * travel 1.14→0.82（应然 0.84/0.76，头高 −2.3%，脸高 +8.3% 残差）、
 * gardener 0.99→0.82（应然 0.81/0.83，头高 +0.8%、脸高 −1.6%）。
 * school/travel 的脸高残差与 sport 同类（倾斜特写眼→下巴纵向占比
 * 天生偏大，两口径不可兼得，以头高为准）。四套 bottom 均未动。详见
 * muse-outfits/size-audit-2026-12-06-peek-side-four.md。
 */
export const OUTFIT_PEEK_SCALE: Record<OutfitId, { side: number; bottom: number }> = {
  default: { side: 0.91, bottom: 1.21 }, // side 经真机复核改按头高口径（原头宽口径 1.26 视觉偏大），见上注
  sport: { side: 0.72, bottom: 0.91 }, // side 经真机复核改按头高口径（原头宽口径 1.13 视觉偏大），见上注
  school: { side: 0.81, bottom: 0.87 }, // side 2026-12-06 按头高口径补复核（原头宽口径 1.04，实测头高 +25%），见上注
  hakama: { side: 0.84, bottom: 1.13 }, // side 同上（原 1.04，实测头高 +23%）
  travel: { side: 0.82, bottom: 1.12 }, // side 同上（原 1.14，实测头高 +36%）
  gardener: { side: 0.82, bottom: 0.79 }, // side 同上（原 0.99，实测头高 +22%）
  christmas: { side: 1.0, bottom: 1.51 }, // bottom 经真机复核按头宽口径校准（原占位 1.0 偏小 −36%），见上注；side 未复核、保持 1.0
};
