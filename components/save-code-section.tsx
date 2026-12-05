"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  applySaveCode,
  generateSaveCode,
  inspectSaveCode,
  type SaveSummary,
} from "@/lib/save-code";

// 存档码区（衣橱 / 家具城 / 收藏图鉴 / 小屋四处共用，2026-12-05 定版）：
// 常驻显示当前存档码（随状态实时刷新）+ 复制；粘贴恢复走「校验 → 弹确认 →
// 应用 → 整页刷新」，校验不过给人话原因，绝不静默失败或静默覆盖。
export function SaveCodeSection() {
  const t = useTranslations("SaveCode");
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [paste, setPaste] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ text: string; summary: SaveSummary } | null>(null);
  const [done, setDone] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);

  const refresh = useCallback(() => {
    try {
      const next = generateSaveCode();
      setCode((cur) => (cur === next ? cur : next));
    } catch {
      /* 存储不可用时留空，不挡页面 */
    }
  }, []);

  // 实时更新：挂载即算，之后每 2 秒、窗口聚焦、跨标签页 storage 事件都重算——
  // 玩法状态只写 localStorage、没有统一事件总线，轮询是这里最稳的「实时」。
  useEffect(() => {
    const init = window.setTimeout(refresh, 0);
    const iv = window.setInterval(refresh, 2000);
    const onFocus = () => refresh();
    const onStorage = () => refresh();
    window.addEventListener("focus", onFocus);
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearTimeout(init);
      window.clearInterval(iv);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("storage", onStorage);
    };
  }, [refresh]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* 剪贴板不可用时静默（码本身可见，可手动选） */
    }
  };

  const errorText = (reason: string, version?: number | null): string => {
    switch (reason) {
      case "bad_version":
        return t("errVersion", { version: version ?? "?" });
      case "bad_checksum":
        return t("errChecksum");
      case "not_found":
        return t("errNotFound");
      default:
        return t("errDamaged");
    }
  };

  const handleCheck = () => {
    setError(null);
    setDone(false);
    const text = paste.trim();
    if (!text) {
      setError(t("errNotFound"));
      return;
    }
    const r = inspectSaveCode(text);
    if (!r.ok) {
      setPending(null);
      setError(errorText(r.reason, r.version));
      return;
    }
    setPending({ text, summary: r.summary });
  };

  const handleConfirm = () => {
    if (!pending) return;
    const r = applySaveCode(pending.text);
    if (!r.ok) {
      setPending(null);
      setError(errorText(r.reason, r.version));
      return;
    }
    setPending(null);
    setPaste("");
    setDone(true);
    refresh();
    // 各页面的玩法状态都存在各自组件里，整页刷新是让所有区块立刻回到
    // 恢复后状态的最稳妥办法（聊天里的恢复不走这里、不刷新）。
    window.setTimeout(() => window.location.reload(), 900);
  };

  const summaryLine = (s: SaveSummary) =>
    t("summaryLine", {
      stars: s.stars ?? 0,
      furnitureLevels: s.furnitureLevels,
      stamps: s.stamps,
      harvests: s.harvests ?? 0,
    });

  return (
    <section className="mt-16 border-t border-stone-200 dark:border-stone-800 pt-10">
      <h2 className="text-xl font-serif text-stone-900 dark:text-stone-100 mb-2">{t("title")}</h2>
      <p className="text-sm text-stone-500 dark:text-stone-400 font-light leading-relaxed max-w-2xl mb-6">
        {t("desc")}
      </p>

      <p className="text-[11px] tracking-wider uppercase text-stone-400 mb-2">{t("yourCode")}</p>
      <div className="flex items-start gap-3">
        <code className="flex-1 break-all text-[11px] leading-relaxed font-mono bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-3 max-h-32 overflow-y-auto select-all">
          {code}
        </code>
        <button
          onClick={handleCopy}
          className="shrink-0 bg-stone-900 dark:bg-stone-100 text-stone-50 dark:text-stone-900 px-4 py-2.5 text-xs tracking-wider uppercase font-medium cursor-pointer hover:bg-stone-800 dark:hover:bg-stone-200 transition-colors"
        >
          {copied ? t("copied") : t("copy")}
        </button>
      </div>

      <p className="text-[11px] tracking-wider uppercase text-stone-400 mt-10 mb-2">{t("restoreTitle")}</p>
      <div className="flex items-start gap-3">
        <textarea
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
          rows={3}
          placeholder={t("restorePlaceholder")}
          className="flex-1 resize-none bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 px-3 py-2.5 text-sm font-mono outline-none focus:border-stone-400 dark:focus:border-stone-600 transition-colors"
        />
        <button
          onClick={handleCheck}
          className="shrink-0 border border-stone-900 dark:border-stone-100 text-stone-900 dark:text-stone-100 px-4 py-2.5 text-xs tracking-wider uppercase font-medium cursor-pointer hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
        >
          {t("restoreButton")}
        </button>
      </div>

      {error && (
        <p className="mt-3 text-sm text-red-600 dark:text-red-400 font-light">{error}</p>
      )}
      {done && (
        <p className="mt-3 text-sm text-emerald-600 dark:text-emerald-400 font-light">{t("success")}</p>
      )}

      {pending && (
        <div className="mt-4 border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-4">
          <p className="text-sm font-medium text-stone-900 dark:text-stone-100 mb-1">{t("confirmTitle")}</p>
          <p className="text-sm text-stone-600 dark:text-stone-300 font-light mb-1">{summaryLine(pending.summary)}</p>
          <p className="text-xs text-stone-500 dark:text-stone-400 font-light mb-4">{t("confirmDesc")}</p>
          <div className="flex gap-3">
            <button
              onClick={handleConfirm}
              className="bg-stone-900 dark:bg-stone-100 text-stone-50 dark:text-stone-900 px-4 py-2 text-xs tracking-wider uppercase font-medium cursor-pointer hover:bg-stone-800 dark:hover:bg-stone-200 transition-colors"
            >
              {t("confirmYes")}
            </button>
            <button
              onClick={() => setPending(null)}
              className="border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-200 px-4 py-2 text-xs tracking-wider uppercase font-medium cursor-pointer hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
            >
              {t("cancel")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
