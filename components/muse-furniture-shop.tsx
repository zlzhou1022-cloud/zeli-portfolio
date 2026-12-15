"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { isOwnerMode } from "@/lib/owner";
import {
  FURNITURE,
  FURNITURE_SLOTS,
  MAX_LEVEL,
  ROOM_KEY,
  UPGRADE_COST,
  artLevelFor,
  buyFurniture,
  claimFund,
  displayLevel,
  effectiveLevel,
  furnitureLayers,
  furnitureLevel,
  loadSave,
  persistSave,
  setDisplayLevel,
  settle,
  upgradeFurniture,
  type FurnitureId,
  type RoomSave,
} from "@/lib/room";
import { recordMemory } from "@/lib/memories";
import { NoticeToast } from "@/components/notice-toast";

// 小屋家具城（小屋玩法内的家具页，一期页面拆分 2026-12-05）：购买/逐件升级/
// 外观切换/装修基金领取都在这里。规则全在 lib/room.ts，本组件只渲染与调度。
export function MuseFurnitureShop() {
  const tf = useTranslations("Furniture");
  const tr = useTranslations("Room");
  const [save, setSave] = useState<RoomSave | null>(null);
  const [notice, setNotice] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);
  const saveRef = useRef<RoomSave | null>(null);
  const noticeTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const init = window.setTimeout(() => {
      const s = settle(loadSave(Date.now()), Date.now());
      saveRef.current = s;
      setSave(s);
    }, 0);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== ROOM_KEY || !e.newValue) return;
      const s = settle(loadSave(Date.now()), Date.now());
      saveRef.current = s;
      setSave(s);
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearTimeout(init);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const flash = (msg: string, kind: "ok" | "err" = "ok") => {
    setNotice({ msg, kind });
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4200);
  };

  const commit = (fn: (s: RoomSave) => void) => {
    const prev = saveRef.current;
    if (!prev) return;
    const next: RoomSave = {
      ...prev,
      owned: [...prev.owned],
      levels: { ...prev.levels },
      display: { ...prev.display },
      care: { ...prev.care },
      dash: { ...prev.dash },
      quiz: { ...prev.quiz },
      discovery: { ...prev.discovery },
      interactions: { ...prev.interactions },
      wish: prev.wish ? { ...prev.wish, days: [...prev.wish.days] } : null,
    };
    fn(next);
    persistSave(next);
    saveRef.current = next;
    setSave(next);
  };

  if (!save) {
    return (
      <div className="w-full rounded-xl border border-stone-200 dark:border-stone-800 bg-[#f7f1e5] dark:bg-stone-900 aspect-[16/9] animate-pulse" />
    );
  }

  const owner = isOwnerMode();

  const onBuy = (fid: FurnitureId) => {
    let ok = false;
    commit((s) => {
      ok = buyFurniture(s, fid);
    });
    if (ok) {
      flash(tf("boughtLine"));
      recordMemory("furniture", fid);
    } else {
      flash(tf("notEnough"), "err");
    }
  };

  const onUpgrade = (fid: FurnitureId) => {
    let ok = false;
    commit((s) => {
      ok = upgradeFurniture(s, fid);
    });
    if (ok) flash(tf("upgradedLine"));
    else flash(tf("notEnough"), "err");
  };

  const onDisplay = (fid: FurnitureId, lv: number) => {
    commit((s) => {
      setDisplayLevel(s, fid, lv);
    });
  };

  const onClaimFund = () => {
    let ok = false;
    commit((s) => {
      ok = claimFund(s);
    });
    if (ok) flash(tf("fundDone"));
  };

  return (
    <div className="space-y-6">
      {/* 余额 */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-stone-200 dark:border-stone-800 p-4 bg-white/60 dark:bg-stone-900/40">
        <span className="text-sm font-medium text-amber-600 dark:text-amber-400">
          ★ {owner ? "∞" : save.stars}{" "}
          <span className="text-stone-500 dark:text-stone-400 font-normal">{tf("starsLabel")}</span>
        </span>
      </div>

      {/* 新手装修基金（领后消失；与欢迎礼分开记账） */}
      {!save.fundClaimed && (
        <div className="rounded-xl border border-dashed border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-4 space-y-2">
          <h2 className="text-sm font-medium text-amber-700 dark:text-amber-300">🎁 {tf("fundTitle")}</h2>
          <p className="text-sm text-stone-700 dark:text-stone-200 leading-relaxed">{tf("fundDesc")}</p>
          <button
            type="button"
            onClick={onClaimFund}
            className="rounded-full bg-amber-500 hover:bg-amber-400 text-white px-4 py-1.5 text-sm font-medium cursor-pointer transition-colors"
          >
            {tf("fundClaim")}
          </button>
          <p className="text-xs text-stone-400">{tf("fundNote")}</p>
        </div>
      )}

      {/* 家具陈列：逐槽位购买/升级/外观切换 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {FURNITURE_SLOTS.map((fid) => {
          const def = FURNITURE[fid];
          const lv = effectiveLevel(save, fid);
          const owned = lv >= 1;
          const disp = displayLevel(save, fid);
          const art = artLevelFor(save, fid);
          const thumb = furnitureLayers(def, art)?.alone[0];
          return (
            <div
              key={fid}
              className="rounded-xl border border-stone-200 dark:border-stone-800 overflow-hidden bg-[#faf6ec] dark:bg-stone-900/40"
            >
              <div className="h-36 flex items-end justify-center pt-3">
                {thumb && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={thumb} alt="" className="max-h-full w-auto object-contain" draggable={false} />
                )}
              </div>
              <div className="p-4 space-y-3">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <p className="font-medium text-stone-800 dark:text-stone-100">{tr(`furnitureNames.${fid}`)}</p>
                  <span className="text-xs text-stone-500 dark:text-stone-400">
                    {owned
                      ? tf("levelLabel", { level: lv, name: tf(`levelNames.${lv}`) })
                      : tf("notOwned")}
                  </span>
                </div>

                {!owned ? (
                  <button
                    type="button"
                    onClick={() => onBuy(fid)}
                    className="w-full px-3 py-2 text-sm rounded-full bg-stone-900 dark:bg-stone-100 text-stone-50 dark:text-stone-900 font-medium cursor-pointer hover:bg-stone-700 dark:hover:bg-stone-300 transition-colors"
                  >
                    ★ {def.price} · {tf("buy")}
                  </button>
                ) : lv < MAX_LEVEL ? (
                  <button
                    type="button"
                    onClick={() => onUpgrade(fid)}
                    className="w-full px-3 py-2 text-sm rounded-full bg-amber-500 text-white font-medium cursor-pointer hover:bg-amber-400 transition-colors"
                  >
                    ★ {UPGRADE_COST[fid]} · {tf("upgrade", { level: lv + 1 })}
                  </button>
                ) : (
                  <p className="text-xs text-emerald-600 dark:text-emerald-400">✓ {tf("maxLevel")}</p>
                )}

                {owned && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-stone-500 dark:text-stone-400">{tf("displayLabel")}</span>
                      {Array.from({ length: lv }, (_, i) => i + 1).map((l) => (
                        <button
                          key={l}
                          type="button"
                          onClick={() => onDisplay(fid, l)}
                          className={`px-2.5 py-1 text-xs rounded-full cursor-pointer transition-colors ${
                            disp === l
                              ? "bg-rose-500 text-white"
                              : "border border-stone-300 dark:border-stone-600 text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800"
                          }`}
                        >
                          {tf("levelLabel", { level: l, name: tf(`levelNames.${l}`) })}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* 等级预览排：买/升级前先看清四级外观与每级要攒的星。
                    已达等级实图且可点切换展示（复用 setDisplayLevel）；下一级实图
                    带价（Lv1 是购买价、其余是该级升级差价）；更高级同图涂黑剪影
                    + 琥珀 ?，与图鉴 darkCell 同一套视觉语言（brightness(0)）。 */}
                <div className="space-y-1.5">
                  <p className="text-xs text-stone-500 dark:text-stone-400">{tf("previewLabel")}</p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {Array.from({ length: MAX_LEVEL }, (_, i) => i + 1).map((l) => {
                      const pThumb = furnitureLayers(def, l)?.alone[0];
                      const reached = l <= lv;
                      const isDisp = owned && disp === l;
                      const stepPrice = l === 1 ? def.price : UPGRADE_COST[fid];
                      const caption = (
                        <>
                          <p className="text-[10px] leading-tight text-stone-600 dark:text-stone-300">
                            {tf("levelLabel", { level: l, name: tf(`levelNames.${l}`) })}
                          </p>
                          {isDisp ? (
                            <p className="text-[10px] leading-tight font-medium text-rose-500 dark:text-rose-400">
                              {tf("displayLabel")}
                            </p>
                          ) : !reached ? (
                            <p className="text-[10px] leading-tight font-medium text-amber-600 dark:text-amber-400">
                              ★ {stepPrice}
                            </p>
                          ) : null}
                        </>
                      );
                      const imgBox = (dark: boolean) => (
                        <div className="relative h-14 flex items-end justify-center pt-1.5 overflow-hidden">
                          {pThumb && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={pThumb}
                              alt=""
                              className="max-h-full w-auto object-contain"
                              style={dark ? { filter: "brightness(0)" } : undefined}
                              draggable={false}
                            />
                          )}
                          {dark && (
                            <span
                              className="absolute inset-0 flex items-center justify-center text-2xl font-bold text-amber-500 drop-shadow-[0_1px_2px_rgba(0,0,0,0.35)]"
                              aria-hidden
                            >
                              ?
                            </span>
                          )}
                        </div>
                      );
                      if (reached) {
                        return (
                          <button
                            key={l}
                            type="button"
                            onClick={() => onDisplay(fid, l)}
                            className={`rounded-lg border px-1 pb-1.5 text-center cursor-pointer transition-colors ${
                              isDisp
                                ? "border-rose-400 ring-1 ring-rose-400 bg-rose-50/60 dark:bg-rose-950/20"
                                : "border-stone-200 dark:border-stone-700 hover:bg-white/70 dark:hover:bg-stone-800/60"
                            }`}
                          >
                            {imgBox(false)}
                            {caption}
                          </button>
                        );
                      }
                      return (
                        <div
                          key={l}
                          className="rounded-lg border border-stone-200 dark:border-stone-700 px-1 pb-1.5 text-center"
                        >
                          {imgBox(l > lv + 1)}
                          {caption}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <NoticeToast notice={notice?.msg ?? null} kind={notice?.kind} />
    </div>
  );
}
