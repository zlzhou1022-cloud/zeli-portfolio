"use client";

// 全局浮动提示（站长 2026-12-15 反馈家具城购买失败「没有任何反馈」后新增）：
// 原先各商店的提示都渲染在页面顶部的余额栏里，手机上滚到下面的卡片点购买时
// 提示出现在屏幕外，成功有卡片状态变化兜底、失败则看起来毫无反应。
// 改为固定在屏幕底部中央的浮层，不管滚到哪都看得见；不拦截点击。
export function NoticeToast({
  notice,
  kind = "ok",
}: {
  notice: string | null;
  kind?: "ok" | "err";
}) {
  if (!notice) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-none fixed bottom-6 left-1/2 z-50 max-w-[calc(100vw-3rem)] -translate-x-1/2 rounded-full px-4 py-2 text-center text-sm font-medium shadow-xl animate-in fade-in slide-in-from-bottom-2 duration-300 ${
        kind === "err"
          ? "bg-rose-600 text-white dark:bg-rose-500"
          : "bg-stone-900 text-stone-50 dark:bg-stone-100 dark:text-stone-900"
      }`}
    >
      {notice}
    </div>
  );
}
