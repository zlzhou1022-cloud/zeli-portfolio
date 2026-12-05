import { supabaseAdmin } from "@/lib/supabase-admin";
import { getTripById, type Photo } from "@/lib/travel-data";
import cnMessages from "@/messages/cn.json";

// 照片评论的服务端数据层（2026-12-05）。仅供 Server Component /
// Server Action / API 路由导入——supabaseAdmin（service role）绝不进浏览器。
//
// 定位口径：评论按 (trip_id, photo_key) 挂照片本体。photo_key 是照片在
// Supabase Storage 里的路径段（如 'hokuriku2025May/p08.jpg'，即
// travel-data 里 getImageUrl 的入参），从 Photo.src 的 URL 尾段截取。
// 绝不按页码存：相册重排只改序号、不改路径，评论不会串位；序号只在
// 展示/跳转时按 travel-data 当前顺序现算。

const STORAGE_PREFIX = "/storage/v1/object/public/travels/";

export function photoKeyFromSrc(src: string): string {
  const i = src.indexOf(STORAGE_PREFIX);
  return i >= 0 ? src.slice(i + STORAGE_PREFIX.length) : src;
}

export interface ResolvedPhoto {
  index: number; // 1 起的当前序号（仅展示/跳转用）
  photo: Photo;
  key: string;
}

// 按 key 在相册当前顺序里定位照片；找不到（照片已删/改名）返回 null。
export function resolvePhoto(tripId: string, photoKey: string): ResolvedPhoto | null {
  const trip = getTripById(tripId);
  if (!trip) return null;
  for (let i = 0; i < trip.photos.length; i++) {
    if (photoKeyFromSrc(trip.photos[i].src) === photoKey) {
      return { index: i + 1, photo: trip.photos[i], key: photoKey };
    }
  }
  return null;
}

export function tripTitleCn(tripId: string): string {
  const trips = (cnMessages as { Trips?: Record<string, { title?: string }> }).Trips;
  return trips?.[tripId]?.title ?? tripId;
}

export function captionCn(tripId: string, index: number | null): string {
  if (!index) return "";
  const trips = (cnMessages as {
    Trips?: Record<string, { photos?: Record<string, string> }>;
  }).Trips;
  return trips?.[tripId]?.photos?.[String(index)] ?? "";
}

export interface PhotoCommentRow {
  id: string;
  trip_id: string;
  photo_key: string;
  name: string;
  message: string;
  region: string | null;
  hidden: boolean;
  created_at: string;
}

// 判断「表还不存在」类错误（建表 SQL 未跑时前台/后台/内部接口一律降级为空，
// 不让新功能在建表前把页面打挂）。PostgREST 缺表错误码 PGRST205，
// PostgREST 找不到表的 message 也兜底匹配。
export function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "PGRST205" || error.code === "42P01") return true;
  return /photo_comments/.test(error.message ?? "") && /not exist|find the table|schema cache/i.test(error.message ?? "");
}

// ---------- 日报内部接口用：某 JST 自然日的新增留言 + 照片评论 ----------

export interface DayGuestbookPost {
  author: string;
  title: string | null;
  content: string;
  region: string | null;
  created_at: string;
  is_visible: boolean;
}

export interface DayPhotoComment extends PhotoCommentRow {
  tripTitle: string;
  photoIndex: number | null;
  caption: string;
}

export interface DayComments {
  date: string; // YYYY-MM-DD (JST)
  guestbook: DayGuestbookPost[];
  photoComments: DayPhotoComment[];
  photoCommentsAvailable: boolean; // photo_comments 表不存在时为 false
}

// JST 自然日 [00:00, 次日 00:00) 对应的 UTC ISO 窗口。
export function jstDayWindowUtc(date: string): { start: string; end: string } {
  const start = new Date(`${date}T00:00:00+09:00`);
  const end = new Date(start.getTime() + 24 * 3600 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

export async function getDayComments(date: string): Promise<DayComments> {
  const { start, end } = jstDayWindowUtc(date);

  const gb = await supabaseAdmin
    .from("guestbook")
    .select("author,title,content,region,created_at,is_visible")
    .gte("created_at", start)
    .lt("created_at", end)
    .order("created_at", { ascending: true });
  if (gb.error) {
    console.error("[daily-comments] guestbook query failed:", gb.error.message);
  }
  const guestbook: DayGuestbookPost[] = gb.error ? [] : (gb.data ?? []);

  let photoComments: DayPhotoComment[] = [];
  let photoCommentsAvailable = true;
  const pc = await supabaseAdmin
    .from("photo_comments")
    .select("id,trip_id,photo_key,name,message,region,hidden,created_at")
    .gte("created_at", start)
    .lt("created_at", end)
    .order("created_at", { ascending: true });
  if (pc.error) {
    // 缺表（建表 SQL 未跑）或查询失败都视为照片评论暂不可用；
    // 总留言板部分不受影响，日报只在照片评论一节降级。
    photoCommentsAvailable = false;
    if (!isMissingTableError(pc.error)) {
      console.error("[daily-comments] photo_comments query failed:", pc.error.message);
    }
  } else {
    photoComments = (pc.data ?? []).map((row) => {
      const resolved = resolvePhoto(row.trip_id, row.photo_key);
      const index = resolved?.index ?? null;
      return {
        ...(row as PhotoCommentRow),
        tripTitle: tripTitleCn(row.trip_id),
        photoIndex: index,
        caption: captionCn(row.trip_id, index),
      };
    });
  }

  return { date, guestbook, photoComments, photoCommentsAvailable };
}
