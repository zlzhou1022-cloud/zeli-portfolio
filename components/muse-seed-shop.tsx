"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { loadSave } from "@/lib/room";
import { isOwnerMode } from "@/lib/owner";
import { NoticeToast } from "@/components/notice-toast";
import {
  RARITY_BADGE_CLASS,
  SPECIES,
  SPECIES_ORDER,
  type GardenSave,
  type SpeciesId,
  buySeed,
  isSeasonal,
  loadGarden,
  speciesOnSale,
  stageSrc,
} from "@/lib/garden";

// 种子商店（2026-12-05 花园改造）：买种子从花园主页的长列拆成专属商店页，
// 动线与小屋→家具城一致。价格/稀有度/季节窗口全走 lib/garden.ts 单一数据源。
// 限定物种非开放期仍可看、不可买；美术未入册的物种（圣诞树）先立卡占位不售卖。
export function MuseSeedShop() {
  const t = useTranslations("Garden");
  const [garden, setGarden] = useState<GardenSave | null>(null);
  const [stars, setStars] = useState(0);
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(0);
  const noticeTimer = useRef<number | undefined>(undefined);

  const flashErr = (msg: string) => {
    setNotice(msg);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(""), 4200);
  };

  const refresh = () => {
    setGarden(loadGarden());
    setStars(loadSave(Date.now()).stars);
    setNow(Date.now());
  };

  useEffect(() => {
    const id = setTimeout(refresh, 0);
    return () => clearTimeout(id);
  }, []);

  if (!garden) {
    return <div className="w-full rounded-xl border border-stone-200 dark:border-stone-800 bg-[#f7f1e5] dark:bg-stone-900 aspect-[16/9] animate-pulse" />;
  }

  const onBuy = (sp: SpeciesId) => {
    if (buySeed(sp)) {
      refresh();
      setNotice("");
    } else {
      flashErr(t("notEnough"));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <span className="text-sm font-medium text-amber-600 dark:text-amber-400">
          ★ {isOwnerMode() ? "∞" : stars} <span className="text-stone-500 dark:text-stone-400 font-normal">{t("starsLabel")}</span>
        </span>
        <span className="text-sm text-stone-600 dark:text-stone-300">🌱 {t("harvestCount", { count: garden.totalHarvests })}</span>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        {SPECIES_ORDER.map((sp) => {
          const def = SPECIES[sp];
          const onSale = speciesOnSale(sp, now);
          const seasonal = isSeasonal(sp);
          return (
            <div key={sp} className="rounded-xl border border-stone-200 dark:border-stone-800 p-4 text-center bg-white/60 dark:bg-stone-900/40 flex flex-col">
              {def.artReady ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={stageSrc(sp, 4)} alt="" className="h-24 w-auto mx-auto" draggable={false} />
              ) : (
                // 美术未入册：占位剪影，不拿未定稿图露面
                <div className="h-24 flex items-center justify-center" aria-hidden>
                  <span className="text-6xl opacity-25 grayscale select-none">🎄</span>
                </div>
              )}
              <p className="text-sm font-medium text-stone-700 dark:text-stone-200 mt-2">{t(`speciesNames.${sp}`)}</p>
              <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1">
                <span className={`text-[10px] rounded-full px-1.5 py-0.5 font-medium ${RARITY_BADGE_CLASS[def.rarity]}`}>
                  {t(`rarityNames.${def.rarity}`)}
                </span>
                {seasonal && (
                  <span className="text-[10px] rounded-full bg-rose-100 dark:bg-rose-900/50 text-rose-500 px-1.5 py-0.5">
                    {t("seasonal")}
                  </span>
                )}
              </div>
              {seasonal && def.season && (
                <p className="text-[11px] text-stone-400 mt-1">
                  {t("seasonWindow", { start: def.season.start, end: def.season.end })}
                </p>
              )}
              <p className="text-xs text-stone-400 mt-1">{t("seedOwned", { count: garden.seeds[sp] })}</p>
              <div className="mt-auto pt-3">
                {!def.artReady ? (
                  <span className="inline-block rounded-full bg-stone-100 dark:bg-stone-800 text-stone-500 dark:text-stone-400 px-3 py-1.5 text-xs">
                    {t("artPreparing")}
                  </span>
                ) : !onSale ? (
                  <span className="inline-block rounded-full bg-stone-100 dark:bg-stone-800 text-stone-500 dark:text-stone-400 px-3 py-1.5 text-xs">
                    {t("notOpen")}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onBuy(sp)}
                    className="rounded-full bg-emerald-500 hover:bg-emerald-600 text-white px-4 py-1.5 text-xs font-medium transition-colors cursor-pointer"
                  >
                    {t("buySeed")} · {isOwnerMode() ? "∞" : `${def.price}★`}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-xs text-stone-400 leading-relaxed">{t("shopNote")}</p>

      <NoticeToast notice={notice || null} kind="err" />
    </div>
  );
}
