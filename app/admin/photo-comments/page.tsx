import { supabaseAdmin } from "@/lib/supabase-admin";
import { revalidatePath } from "next/cache";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getAllTrips } from "@/lib/travel-data";
import { jstDateString } from "@/lib/visits";
import {
  resolvePhoto,
  tripTitleCn,
  captionCn,
  isMissingTableError,
  type PhotoCommentRow,
} from "@/lib/photo-comments";
import { AdminThemeToggle } from "../guestbook/admin-theme-toggle";
import { PhotoFeedClient, type FeedRow } from "./feed-client";

export const dynamic = "force-dynamic";

// 照片评论管理（2026-12-05）：聚合信息流——所有照片的评论按时间倒序混排
// 一页总览，带缩略图/相册/序号/图说定位；可按相册、单张照片、今日新增
// 筛选。登录态与留言板后台共用 admin_session（未登录踢回留言板后台登录）。
export default async function AdminPhotoCommentsPage({
  searchParams,
}: {
  searchParams: Promise<{ trip?: string; key?: string; today?: string; p?: string }>;
}) {
  const cookieStore = await cookies();
  const isAdmin = cookieStore.get("admin_session")?.value === process.env.ADMIN_PASSWORD;
  if (!isAdmin) {
    redirect("/admin/guestbook");
  }

  const { trip: tripFilter, key: keyFilter, today: todayParam, p } = await searchParams;
  const todayOnly = todayParam === "1";
  const todayJst = jstDateString(new Date());
  const todayStartUtc = new Date(`${todayJst}T00:00:00+09:00`).toISOString();

  const pageSize = 20;
  const currentPage = Math.max(1, parseInt(p || "1") || 1);
  const start = (currentPage - 1) * pageSize;
  const end = start + pageSize - 1;

  let query = supabaseAdmin
    .from("photo_comments")
    .select("id,trip_id,photo_key,name,message,region,hidden,created_at", { count: "exact" })
    .order("created_at", { ascending: false });
  if (tripFilter) query = query.eq("trip_id", tripFilter);
  if (keyFilter) query = query.eq("photo_key", keyFilter);
  if (todayOnly) query = query.gte("created_at", todayStartUtc);
  const { data, count, error } = await query.range(start, end);

  const tableMissing = isMissingTableError(error);
  if (error && !tableMissing) {
    console.error("[admin/photo-comments] query failed:", error.message);
  }

  // 今日新增总数（页头小计，不受当前筛选影响）
  let todayCount = 0;
  if (!tableMissing) {
    const tc = await supabaseAdmin
      .from("photo_comments")
      .select("id", { count: "exact", head: true })
      .gte("created_at", todayStartUtc);
    todayCount = tc.count ?? 0;
  }

  const rows: FeedRow[] = (tableMissing || error ? [] : ((data ?? []) as PhotoCommentRow[])).map((row) => {
    const resolved = resolvePhoto(row.trip_id, row.photo_key);
    const index = resolved?.index ?? null;
    return {
      id: row.id,
      name: row.name,
      message: row.message,
      region: row.region,
      hidden: row.hidden,
      created_at: row.created_at,
      tripId: row.trip_id,
      photoKey: row.photo_key,
      tripTitle: tripTitleCn(row.trip_id),
      photoIndex: index,
      caption: captionCn(row.trip_id, index),
      thumb: resolved?.photo.src ?? null,
      photoHref: index ? `/cn/travels/${row.trip_id}?p=${index}` : null,
      isToday: jstDateString(new Date(row.created_at)) === todayJst,
    };
  });

  const totalPage = Math.ceil((count || 0) / pageSize);
  const trips = getAllTrips().map((t) => ({ id: t.id, title: tripTitleCn(t.id) }));

  async function toggleHiddenAction(id: string, currentHidden: boolean) {
    "use server";
    await supabaseAdmin.from("photo_comments").update({ hidden: !currentHidden }).eq("id", id);
    revalidatePath("/admin/photo-comments");
  }

  async function deleteAction(id: string) {
    "use server";
    await supabaseAdmin.from("photo_comments").delete().eq("id", id);
    revalidatePath("/admin/photo-comments");
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 py-10 px-6 transition-colors">
      <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in duration-500">
        <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center bg-white dark:bg-slate-900 p-6 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 transition-colors gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">📸 照片评论管理</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              共 {count || 0} 条 · 今日新增 {todayCount} 条。当前第 {currentPage} 页。
            </p>
          </div>
          <div className="flex items-center gap-3">
            <AdminThemeToggle />
            <Link
              href="/admin/guestbook"
              className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg text-sm font-medium hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shadow-sm"
            >
              💬 留言板管理
            </Link>
            <Link
              href="/admin/monitor"
              className="px-4 py-2 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 border border-red-100 dark:border-red-800/30 rounded-lg text-sm font-bold hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors shadow-sm"
            >
              🛡️ 监控大屏
            </Link>
          </div>
        </header>

        {tableMissing && (
          <div className="p-4 bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-300 rounded-lg shadow-sm text-sm">
            photo_comments 表还不存在：请在 Supabase 控制台 SQL editor 执行仓库 db/photo_comments.sql 后刷新本页。
          </div>
        )}
        {error && !tableMissing && (
          <div className="p-4 bg-red-100 text-red-600 rounded-lg shadow-sm">数据拉取失败: {error.message}</div>
        )}

        <PhotoFeedClient
          rows={rows}
          trips={trips}
          tripFilter={tripFilter ?? ""}
          keyFilter={keyFilter ?? ""}
          todayOnly={todayOnly}
          currentPage={currentPage}
          totalPage={totalPage}
          toggleHiddenAction={toggleHiddenAction}
          deleteAction={deleteAction}
        />
      </div>
    </div>
  );
}
