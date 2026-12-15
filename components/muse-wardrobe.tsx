"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  OUTFIT_READY,
  getCurrentOutfit,
  outfitStatus,
  poseSrc,
  setCurrentOutfit,
  visibleOutfits,
  type OutfitId,
} from "@/lib/outfit";

// 慕斯的衣橱（全站页，一期页面拆分 2026-12-05）：全部服装的展示与换装都在这里，
// 桌宠气泡的「换装」只做跳转。解锁判定/进度全走 lib/outfit.ts，本组件只渲染。
export function MuseWardrobe() {
  const tw = useTranslations("Wardrobe");
  const [current, setCurrent] = useState<OutfitId>("default");
  const [mounted, setMounted] = useState(false);
  const [, setTick] = useState(0);

  useEffect(() => {
    setMounted(true);
    setCurrent(getCurrentOutfit());
    const sync = () => setCurrent(getCurrentOutfit());
    const bump = () => setTick((n) => n + 1);
    window.addEventListener("muse:outfit-changed", sync);
    window.addEventListener("muse:progress", bump);
    return () => {
      window.removeEventListener("muse:outfit-changed", sync);
      window.removeEventListener("muse:progress", bump);
    };
  }, []);

  // 已解锁的排前面（站长 2026-12-15）：组内保持原有顺序（稳定排序）。
  // 解锁判定读 localStorage，SSR 时只有默认装解锁——挂载后再排序，避免水合不一致。
  const outfits = visibleOutfits();
  const ordered = mounted
    ? [...outfits].sort(
        (a, b) => Number(outfitStatus(b).unlocked) - Number(outfitStatus(a).unlocked),
      )
    : outfits;

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
      {ordered.map((id) => {
        const st = outfitStatus(id);
        const ready = OUTFIT_READY.includes(id);
        const wearing = current === id;
        return (
          <div
            key={id}
            className="rounded-xl border border-stone-200 dark:border-stone-800 overflow-hidden bg-[#faf6ec] dark:bg-stone-900/40 flex flex-col"
          >
            <div className="relative h-48 flex items-end justify-center pt-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={ready ? poseSrc(id, "look") : `/muse-pet/${id}/preview.webp`}
                alt=""
                className="max-h-full w-auto object-contain"
                style={st.unlocked ? undefined : { filter: "brightness(0)" }}
                draggable={false}
                onError={(e) => {
                  const el = e.currentTarget;
                  const fallback = poseSrc("default", "look");
                  if (!el.src.endsWith(fallback)) el.src = fallback;
                }}
              />
              {!st.unlocked && (
                <span className="absolute inset-0 flex items-center justify-center text-4xl font-bold text-amber-500 drop-shadow-[0_1px_2px_rgba(0,0,0,0.35)]" aria-hidden>
                  ?
                </span>
              )}
            </div>
            <div className="p-4 space-y-2 flex-1 flex flex-col">
              <p className="font-medium text-stone-800 dark:text-stone-100">{tw(`names.${id}`)}</p>
              {!st.unlocked && (
                <p className="text-xs text-stone-500 dark:text-stone-400 leading-relaxed">
                  {tw(`conditions.${id}`)}
                  {st.progress.target
                    ? ` · ${tw("progress", { value: st.progress.value ?? 0, target: st.progress.target })}`
                    : ""}
                </p>
              )}
              <div className="mt-auto pt-1">
                {wearing ? (
                  <span className="inline-block rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 px-3 py-1.5 text-xs font-medium">
                    {tw("wearing")}
                  </span>
                ) : st.unlocked && ready ? (
                  <button
                    type="button"
                    onClick={() => setCurrentOutfit(id)}
                    className="rounded-full bg-rose-500 text-white px-4 py-1.5 text-sm font-medium cursor-pointer hover:bg-rose-400 transition-colors"
                  >
                    {tw("wear")}
                  </button>
                ) : st.unlocked ? (
                  <span className="inline-block rounded-full bg-stone-100 dark:bg-stone-800 text-stone-500 dark:text-stone-400 px-3 py-1.5 text-xs">
                    {tw("preparing")}
                  </span>
                ) : (
                  <span className="text-sm" aria-hidden>
                    🔒
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
