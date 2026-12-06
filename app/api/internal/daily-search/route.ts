import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { getGscTop, getGscTotals, isSearchConsoleConfigured } from "@/lib/search-console";

// 日报 Lambda 专用内部接口（2026-12-06）：返回 Google Search Console
// 近 7 天搜索汇总 + Top 3 查询词，供日报「搜索流量」一节使用（数据口径
// 见 lib/search-console.ts：窗口截至 JST 今天−3 天，GSC 数据延迟 2–3 天）。
// 鉴权与 /api/internal/daily-visits 完全同款：Authorization: Bearer
// <SUPABASE_SERVICE_ROLE_KEY>，无/错令牌一律 401。
// 降级：服务账号未配置或 GSC 接口失败时返回 200 + { configured: false }，
// 日报侧据此整节略过，绝不因此让日报失败。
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
  if (!isSearchConsoleConfigured()) {
    return NextResponse.json({ configured: false });
  }
  const [totals, top] = await Promise.all([
    getGscTotals(7),
    getGscTop("query", 7, 3),
  ]);
  if (!totals) {
    return NextResponse.json({ configured: false });
  }
  return NextResponse.json({
    configured: true,
    summary: {
      clicks: totals.clicks,
      impressions: totals.impressions,
      position: totals.position,
      windowStart: totals.windowStart,
      windowEnd: totals.windowEnd,
    },
    topQueries: top.map((r) => ({
      query: r.key,
      clicks: r.clicks,
      impressions: r.impressions,
    })),
  });
}
