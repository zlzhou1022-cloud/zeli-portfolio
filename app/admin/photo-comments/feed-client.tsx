"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";

export interface FeedRow {
  id: string;
  name: string;
  message: string;
  region: string | null;
  hidden: boolean;
  created_at: string;
  tripId: string;
  photoKey: string;
  tripTitle: string;
  photoIndex: number | null;
  caption: string;
  thumb: string | null;
  photoHref: string | null;
  isToday: boolean;
}

interface PhotoFeedClientProps {
  rows: FeedRow[];
  trips: { id: string; title: string }[];
  tripFilter: string;
  keyFilter: string;
  todayOnly: boolean;
  currentPage: number;
  totalPage: number;
  toggleHiddenAction: (id: string, currentHidden: boolean) => Promise<void>;
  deleteAction: (id: string) => Promise<void>;
}

// 聚合信息流：全部照片评论按时间倒序混排。筛选（相册 / 单张照片 / 今日）
// 全部走查询参数，服务端收敛结果，不靠翻页大海捞针。
export function PhotoFeedClient({
  rows,
  trips,
  tripFilter,
  keyFilter,
  todayOnly,
  currentPage,
  totalPage,
  toggleHiddenAction,
  deleteAction,
}: PhotoFeedClientProps) {
  const router = useRouter();

  const buildHref = (overrides: { trip?: string; key?: string; today?: boolean; p?: number }) => {
    const params = new URLSearchParams();
    const trip = overrides.trip !== undefined ? overrides.trip : tripFilter;
    const key = overrides.key !== undefined ? overrides.key : keyFilter;
    const today = overrides.today !== undefined ? overrides.today : todayOnly;
    if (trip) params.set("trip", trip);
    if (key) params.set("key", key);
    if (today) params.set("today", "1");
    if (overrides.p && overrides.p > 1) params.set("p", String(overrides.p));
    const qs = params.toString();
    return qs ? `/admin/photo-comments?${qs}` : "/admin/photo-comments";
  };

  const getPageNumbers = () => {
    const pages = [];
    const s = Math.max(1, currentPage - 2);
    const e = Math.min(totalPage, currentPage + 2);
    for (let i = s; i <= e; i++) pages.push(i);
    return pages;
  };

  const filteredPhoto = keyFilter
    ? rows.find((r) => r.photoIndex !== null)
    : null;

  return (
    <div className="space-y-4">
      {/* 筛选栏 */}
      <div className="flex flex-wrap items-center gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 transition-colors">
        <select
          value={tripFilter}
          onChange={(e) => router.push(buildHref({ trip: e.target.value, key: "", p: 1 }))}
          className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-800 dark:text-slate-200 outline-none cursor-pointer"
        >
          <option value="">全部相册</option>
          {trips.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </select>

        <button
          onClick={() => router.push(buildHref({ today: !todayOnly, p: 1 }))}
          className={`px-3 py-2 rounded-lg text-sm font-bold transition-colors cursor-pointer border ${
            todayOnly
              ? "bg-emerald-600 text-white border-emerald-600"
              : "bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-400"
          }`}
        >
          {todayOnly ? "✓ " : ""}只看今日新增
        </button>

        {keyFilter && (
          <span className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300 text-sm font-medium">
            正在看单张照片
            {filteredPhoto ? `：${filteredPhoto.tripTitle} · 第 ${filteredPhoto.photoIndex} 张` : ""}
            <button
              onClick={() => router.push(buildHref({ key: "", p: 1 }))}
              className="font-bold hover:text-blue-900 dark:hover:text-blue-100 cursor-pointer"
              aria-label="清除照片筛选"
            >
              ✕
            </button>
          </span>
        )}

        {(tripFilter || keyFilter || todayOnly) && (
          <Link href="/admin/photo-comments" className="text-sm text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline">
            清除全部筛选
          </Link>
        )}
      </div>

      {/* 信息流 */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 overflow-hidden transition-colors">
        {rows.length === 0 ? (
          <p className="p-10 text-center text-slate-500 dark:text-slate-400 text-sm">没有符合条件的评论。</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/60">
            {rows.map((row) => (
              <li key={row.id} className={`flex gap-4 p-4 hover:bg-slate-50 dark:hover:bg-slate-800/20 transition-colors ${row.hidden ? "opacity-50" : ""}`}>
                {/* 缩略图：点击即按这张照片筛选 */}
                <button
                  onClick={() => router.push(buildHref({ trip: row.tripId, key: row.photoKey, p: 1 }))}
                  className="shrink-0 cursor-pointer group relative"
                  title="只看这张照片的评论"
                >
                  {row.thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={row.thumb} alt={row.caption} className="w-20 h-16 object-cover rounded-lg border border-slate-200 dark:border-slate-700 group-hover:ring-2 ring-blue-400 transition" />
                  ) : (
                    <span className="w-20 h-16 flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-400 text-xs">无图</span>
                  )}
                </button>

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-bold text-slate-800 dark:text-slate-100 text-sm">{row.name}</span>
                    {row.isToday && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-px rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 text-[10px] font-bold">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
                        今日
                      </span>
                    )}
                    {row.hidden && (
                      <span className="px-1.5 py-px rounded-full bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400 text-[10px] font-bold">已隐藏</span>
                    )}
                    <span>{new Date(row.created_at).toLocaleString("zh-CN", { timeZone: "Asia/Tokyo" })} JST</span>
                    {row.region && <span>{row.region}</span>}
                  </div>
                  <p className="mt-1 text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words">{row.message}</p>
                  <div className="mt-1.5 text-xs text-slate-400 truncate">
                    {row.photoHref ? (
                      <Link href={row.photoHref} target="_blank" className="hover:text-blue-500 hover:underline">
                        {row.tripTitle}
                        {row.photoIndex ? ` · 第 ${row.photoIndex} 张` : ""}
                        {row.caption ? ` · ${row.caption}` : ""} ↗
                      </Link>
                    ) : (
                      <span>
                        {row.tripTitle}（照片已不在相册中）
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-2 shrink-0">
                  <button
                    onClick={() => toggleHiddenAction(row.id, row.hidden)}
                    className="px-3 py-1.5 bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400 rounded text-xs font-bold hover:bg-blue-100 transition-colors cursor-pointer"
                  >
                    {row.hidden ? "恢复" : "隐藏"}
                  </button>
                  <button
                    onClick={() => {
                      if (confirm("确定要彻底删除这条照片评论吗？此操作不可逆！")) deleteAction(row.id);
                    }}
                    className="px-3 py-1.5 bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-400 rounded text-xs font-bold hover:bg-red-100 transition-colors cursor-pointer"
                  >
                    删除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 分页 */}
      {totalPage > 1 && (
        <div className="flex items-center justify-center gap-2 pt-2">
          <Link
            href={buildHref({ p: Math.max(1, currentPage - 1) })}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${currentPage === 1 ? "pointer-events-none opacity-30 text-slate-500" : "text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700"}`}
          >
            ← 上一页
          </Link>
          {getPageNumbers().map((num) => (
            <Link
              key={num}
              href={buildHref({ p: num })}
              className={`w-9 h-9 flex items-center justify-center rounded-lg text-sm font-bold transition-all ${
                num === currentPage
                  ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-md"
                  : "text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700"
              }`}
            >
              {num}
            </Link>
          ))}
          <Link
            href={buildHref({ p: Math.min(totalPage, currentPage + 1) })}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${currentPage === totalPage ? "pointer-events-none opacity-30 text-slate-500" : "text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700"}`}
          >
            下一页 →
          </Link>
        </div>
      )}
    </div>
  );
}
