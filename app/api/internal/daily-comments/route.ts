import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { getDayComments } from "@/lib/photo-comments";
import { jstDateString } from "@/lib/visits";

// 日报 Lambda 专用内部接口（2026-12-05）：返回指定 JST 自然日新增的
// 总留言板留言 + 照片评论（照片评论带相册标题 / 当前序号 / 图说摘录），
// 供日报「昨日新留言」一节使用。鉴权与 /api/internal/daily-visits 完全
// 同款：Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>，无/错令牌 401。
export const dynamic = "force-dynamic";

function tokenOk(auth: string | null): boolean {
  const expected = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!expected || !auth || !auth.startsWith("Bearer ")) return false;
  const got = Buffer.from(auth.slice("Bearer ".length));
  const want = Buffer.from(expected);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function GET(req: Request) {
  if (!tokenOk(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const url = new URL(req.url);
  let date = url.searchParams.get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    // 缺省：JST 昨天（日报的报告日）
    date = jstDateString(new Date(Date.now() - 24 * 3600 * 1000));
  }
  const day = await getDayComments(date);
  return NextResponse.json(day);
}
