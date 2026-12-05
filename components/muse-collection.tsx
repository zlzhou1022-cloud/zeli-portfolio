"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import {
  FURNITURE,
  FURNITURE_SLOTS,
  MAX_LEVEL,
  UPGRADE_COST,
  effectiveLevel,
  furnitureLayers,
  loadSave,
  settle,
  type RoomSave,
} from "@/lib/room";
import { OUTFIT_ORDER, outfitStatus, poseSrc, visibleOutfits } from "@/lib/outfit";
import {
  RARITY_BADGE_CLASS,
  SPECIES,
  SPECIES_ORDER,
  loadGarden,
  stageSrc,
  type GardenSave,
} from "@/lib/garden";

// 收藏图鉴（合并图鉴，一期页面拆分 2026-12-05）：家具 16 格（4 槽位 × 4 等级）
// + 服装 6 格。点亮按真实等级/解锁判定；未点亮格涂黑 + 琥珀 ?，并写明解锁
// 方式——解锁文案由 lib/room.ts（价格/升级差价）与 Wardrobe.conditions 现场
// 生成，不在这里硬编码第二份。
// 2026-12-05 花园改造追加植物区（5 格，价格/稀有度走 lib/garden.ts）。
// 完成度口径：家具 + 常驻服装 + 植物计入分母；季节装（圣诞装）是季节福利、
// 不计入分母也不计入已点亮数（否则季节外永远到不了 100%），只在美术入册后
// 作为额外格子展示，点亮按季节窗口判定（lib/outfit.ts outfitStatus）。
export function MuseCollection() {
  const tc = useTranslations("Collection");
  const tf = useTranslations("Furniture");
  const tr = useTranslations("Room");
  const tw = useTranslations("Wardrobe");
  const tg = useTranslations("Garden");
  const locale = useLocale();
  const [save, setSave] = useState<RoomSave | null>(null);
  const [garden, setGarden] = useState<GardenSave | null>(null);
  const [, setTick] = useState(0);

  useEffect(() => {
    const init = window.setTimeout(() => {
      setSave(settle(loadSave(Date.now()), Date.now()));
      setGarden(loadGarden());
    }, 0);
    const bump = () => {
      setSave(settle(loadSave(Date.now()), Date.now()));
      setGarden(loadGarden());
      setTick((n) => n + 1);
    };
    window.addEventListener("muse:progress", bump);
    window.addEventListener("storage", bump);
    return () => {
      window.clearTimeout(init);
      window.removeEventListener("muse:progress", bump);
      window.removeEventListener("storage", bump);
    };
  }, []);

  if (!save || !garden) {
    return (
      <div className="w-full rounded-xl border border-stone-200 dark:border-stone-800 bg-[#f7f1e5] dark:bg-stone-900 aspect-[16/9] animate-pulse" />
    );
  }

  const outfitStates = visibleOutfits().map((id) => ({ id, st: outfitStatus(id) }));
  const furnitureLit = FURNITURE_SLOTS.reduce((n, fid) => n + effectiveLevel(save, fid), 0);
  // 季节装不计完成度：已点亮与总数都只算 OUTFIT_ORDER 的常驻套装
  const outfitLit = outfitStates.filter((o) => o.st.unlocked && OUTFIT_ORDER.includes(o.id)).length;
  const plantLit = SPECIES_ORDER.filter((sp) => garden.album[sp]).length;
  const done = furnitureLit + outfitLit + plantLit;
  const total = FURNITURE_SLOTS.length * MAX_LEVEL + OUTFIT_ORDER.length + SPECIES_ORDER.length;
  const pct = Math.round((done / total) * 100);

  const darkCell = (thumb: string | undefined, label: string, hint: string) => (
    <div className="rounded-xl border border-stone-200 dark:border-stone-800 overflow-hidden bg-[#faf6ec] dark:bg-stone-900/40">
      <div className="relative h-24 flex items-end justify-center pt-2">
        {thumb && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumb} alt="" className="max-h-full w-auto object-contain" style={{ filter: "brightness(0)" }} draggable={false} />
        )}
        <span className="absolute inset-0 flex items-center justify-center text-3xl font-bold text-amber-500 drop-shadow-[0_1px_2px_rgba(0,0,0,0.35)]" aria-hidden>
          ?
        </span>
      </div>
      <div className="p-3 space-y-1">
        <p className="text-[13px] font-medium text-stone-500 dark:text-stone-400">{label}</p>
        <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-snug">{hint}</p>
      </div>
    </div>
  );

  return (
    <div className="space-y-10">
      {/* 总完成度 */}
      <div className="rounded-xl border border-stone-200 dark:border-stone-800 p-4 bg-white/60 dark:bg-stone-900/40 space-y-2">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-sm font-medium text-stone-800 dark:text-stone-100">{tc("progressLabel")}</span>
          <span className="text-sm text-amber-600 dark:text-amber-400 font-medium">{pct}%</span>
          <span className="text-xs text-stone-400">{tc("progressText", { done, total })}</span>
        </div>
        <div className="h-2 rounded-full bg-stone-200 dark:bg-stone-700 overflow-hidden">
          <span className="block h-full bg-amber-400 rounded-full transition-all duration-700" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {/* 家具分区：每槽位一行四格 */}
      <section className="space-y-5">
        <h2 className="text-xl font-serif text-stone-900 dark:text-stone-100">{tc("furnitureSection")}</h2>
        {FURNITURE_SLOTS.map((fid) => {
          const def = FURNITURE[fid];
          const lv = effectiveLevel(save, fid);
          return (
            <div key={fid} className="space-y-2">
              <p className="text-sm font-medium text-stone-700 dark:text-stone-200">{tr(`furnitureNames.${fid}`)}</p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {Array.from({ length: MAX_LEVEL }, (_, i) => i + 1).map((l) => {
                  // 每格用该等级自己的图（点亮格实图、未点亮格同图涂黑剪影）
                  const thumb = furnitureLayers(def, l)?.alone[0];
                  const label = tc("levelLabel", { level: l, name: tf(`levelNames.${l}`) });
                  if (l <= lv) {
                    return (
                      <div key={l} className="rounded-xl border border-stone-200 dark:border-stone-800 overflow-hidden bg-[#faf6ec] dark:bg-stone-900/40">
                        <div className="h-24 flex items-end justify-center pt-2">
                          {thumb && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={thumb} alt="" className="max-h-full w-auto object-contain" draggable={false} />
                          )}
                        </div>
                        <div className="p-3">
                          <p className="text-[13px] font-medium text-stone-800 dark:text-stone-100">{label}</p>
                        </div>
                      </div>
                    );
                  }
                  const hint =
                    l === 1
                      ? tc("unlockBuy", { price: def.price })
                      : tc("unlockUpgrade", {
                          name: tr(`furnitureNames.${fid}`),
                          level: l,
                          price: UPGRADE_COST[fid],
                        });
                  return <div key={l}>{darkCell(thumb, label, hint)}</div>;
                })}
              </div>
            </div>
          );
        })}
      </section>

      {/* 服装分区 */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-4">
          <h2 className="text-xl font-serif text-stone-900 dark:text-stone-100">{tc("outfitSection")}</h2>
          <Link href={`/${locale}/wardrobe`} className="text-xs text-rose-500 dark:text-rose-400 hover:underline">
            {tw("pageTitle")} →
          </Link>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          {outfitStates.map(({ id, st }) => {
            const thumb = poseSrc(id, "look");
            if (st.unlocked) {
              return (
                <div key={id} className="rounded-xl border border-stone-200 dark:border-stone-800 overflow-hidden bg-[#faf6ec] dark:bg-stone-900/40">
                  <div className="h-32 flex items-end justify-center pt-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={thumb} alt="" className="max-h-full w-auto object-contain" draggable={false} />
                  </div>
                  <div className="p-3">
                    <p className="text-[13px] font-medium text-stone-800 dark:text-stone-100">{tw(`names.${id}`)}</p>
                  </div>
                </div>
              );
            }
            const hint =
              tw(`conditions.${id}`) +
              (st.progress.target
                ? ` · ${tw("progress", { value: st.progress.value ?? 0, target: st.progress.target })}`
                : "");
            return <div key={id}>{darkCell(thumb, tw(`names.${id}`), hint)}</div>;
          })}
        </div>
      </section>

      {/* 植物分区（2026-12-05 并入）：收获过点亮，未收获涂黑 + ?，格上标稀有度与种子价 */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-4">
          <h2 className="text-xl font-serif text-stone-900 dark:text-stone-100">{tc("plantSection")}</h2>
          <Link href={`/${locale}/games/garden`} className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline">
            {tg("pageTitle")} →
          </Link>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          {SPECIES_ORDER.map((sp) => {
            const def = SPECIES[sp];
            const rec = garden.album[sp];
            const name = tg(`speciesNames.${sp}`);
            const meta = (
              <div className="flex flex-wrap items-center gap-1">
                <span className={`text-[10px] rounded-full px-1.5 py-0.5 font-medium ${RARITY_BADGE_CLASS[def.rarity]}`}>
                  {tg(`rarityNames.${def.rarity}`)}
                </span>
                <span className="text-[11px] text-stone-400">{tc("plantPrice", { price: def.price })}</span>
              </div>
            );
            if (rec) {
              return (
                <div key={sp} className="rounded-xl border border-stone-200 dark:border-stone-800 overflow-hidden bg-[#faf6ec] dark:bg-stone-900/40">
                  <div className="h-24 flex items-end justify-center pt-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={stageSrc(sp, 4)} alt="" className="max-h-full w-auto object-contain" draggable={false} />
                  </div>
                  <div className="p-3 space-y-1">
                    <p className="text-[13px] font-medium text-stone-800 dark:text-stone-100">{name}</p>
                    {meta}
                    <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-snug">
                      {tg("albumCount", { count: rec.count, first: rec.first })}
                    </p>
                  </div>
                </div>
              );
            }
            // 未点亮：美术已入册的用同图涂黑；未入册（圣诞树）不给图、只留 ? 占位
            const thumb = def.artReady ? stageSrc(sp, 4) : undefined;
            return (
              <div key={sp} className="rounded-xl border border-stone-200 dark:border-stone-800 overflow-hidden bg-[#faf6ec] dark:bg-stone-900/40">
                <div className="relative h-24 flex items-end justify-center pt-2">
                  {thumb && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={thumb} alt="" className="max-h-full w-auto object-contain" style={{ filter: "brightness(0)" }} draggable={false} />
                  )}
                  {!thumb && (
                    <span className="text-5xl opacity-25 grayscale self-center" aria-hidden>
                      🎄
                    </span>
                  )}
                  <span className="absolute inset-0 flex items-center justify-center text-3xl font-bold text-amber-500 drop-shadow-[0_1px_2px_rgba(0,0,0,0.35)]" aria-hidden>
                    ?
                  </span>
                </div>
                <div className="p-3 space-y-1">
                  <p className="text-[13px] font-medium text-stone-500 dark:text-stone-400">{name}</p>
                  {meta}
                  <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-snug">{tc("plantUnlock")}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
