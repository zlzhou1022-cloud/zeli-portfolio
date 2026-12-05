import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { getDayVisits, jstDateString } from "@/lib/visits";

// 日报 Lambda 专用内部接口（2026-12-05）：返回指定 JST 日期去重后的访客列表
// （IP + 地区 + 推测来源），口径与 /admin/monitor 完全一致（同走 lib/visits）。
// 鉴权：Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>——日报 Lambda 的环境
// 变量里本来就持有同一个 Supabase service key（它用该 key 查库/传报告），
// 复用它作共享密钥，两边都不需要新增任何凭证。无令牌/错令牌一律 401。
// 注意：本接口会返回原始 IP，只供站长本人的日报链路使用，切勿放宽鉴权。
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
  const day = await getDayVisits(date);
  return NextResponse.json({ date: day.date, entries: day.entries });
}
