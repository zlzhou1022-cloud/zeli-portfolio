// Google Search Console 取数层（2026-12-06）：给 /admin/monitor 的
// 「Google 搜索流量」卡与日报内部接口 /api/internal/daily-search 提供同源数据。
//
// 凭证：服务账号 JSON 整段放在环境变量 GSC_SERVICE_ACCOUNT_JSON（Vercel
// Production）。不引入 googleapis 大依赖——用 Node crypto 手写服务账号
// JWT（RS256）换 OAuth access token（scope webmasters.readonly），
// token 在内存里缓存到过期前 60 秒。
//
// 降级铁律：未配置（env 缺失/JSON 坏）或 API 出错时，本模块任何函数都
// 不抛错——返回 configured 标记 + null/空列表，页面与接口各自降级展示。
// GSC 数据本身有 2–3 天延迟：统计窗口一律取「截至 JST 今天−3 天」的
// 最近 7 / 28 天，返回里带实际窗口起止日期，展示侧须注明。

import { createSign } from "crypto";
import { jstDateString } from "@/lib/visits";

const SITE_URL = "https://zeli-portfolio.vercel.app/";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const QUERY_URL = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(
  SITE_URL,
)}/searchAnalytics/query`;
const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const FETCH_TIMEOUT_MS = 8000;
// GSC 数据延迟：窗口终点固定为 JST 今天往前推 3 天。
const DATA_LAG_DAYS = 3;

export interface GscTotals {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GscWindowTotals extends GscTotals {
  windowStart: string; // YYYY-MM-DD (JST 口径的 GSC 日期)
  windowEnd: string;
}

export interface GscTopRow {
  key: string; // 查询词或页面完整 URL
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface SearchConsoleSummary {
  configured: boolean;
  totals28: GscWindowTotals | null;
  totals7: GscWindowTotals | null;
  topQueries: GscTopRow[]; // 近 28 天，至多 10 条
  topPages: GscTopRow[]; // 近 28 天，至多 10 条
}

interface ServiceAccount {
  clientEmail: string;
  privateKey: string;
}

function loadServiceAccount(): ServiceAccount | null {
  const raw = process.env.GSC_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      client_email?: string;
      private_key?: string;
    };
    if (!parsed.client_email || !parsed.private_key) return null;
    return { clientEmail: parsed.client_email, privateKey: parsed.private_key };
  } catch {
    return null;
  }
}

export function isSearchConsoleConfigured(): boolean {
  return loadServiceAccount() !== null;
}

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

let tokenCache: { token: string; expiresAt: number } | null = null;

async function getAccessToken(sa: ServiceAccount): Promise<string | null> {
  if (tokenCache && tokenCache.expiresAt > Date.now() + 60_000) {
    return tokenCache.token;
  }
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claims = base64url(
      JSON.stringify({
        iss: sa.clientEmail,
        scope: SCOPE,
        aud: TOKEN_URL,
        iat: nowSec,
        exp: nowSec + 3600,
      }),
    );
    const signer = createSign("RSA-SHA256");
    signer.update(`${header}.${claims}`);
    const signature = signer.sign(sa.privateKey).toString("base64url");
    const assertion = `${header}.${claims}.${signature}`;

    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!data.access_token) return null;
    tokenCache = {
      token: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    };
    return tokenCache.token;
  } catch {
    return null;
  }
}

interface GscApiRow {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
}

async function gscQuery(
  token: string,
  body: Record<string, unknown>,
): Promise<GscApiRow[] | null> {
  try {
    const res = await fetch(QUERY_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { rows?: GscApiRow[] };
    return data.rows ?? [];
  } catch {
    return null;
  }
}

// 窗口：endDate = JST 今天 − 3 天；startDate = endDate − (days−1) 天。
function windowFor(days: number): { startDate: string; endDate: string } {
  const end = new Date(Date.now() - DATA_LAG_DAYS * 24 * 3600 * 1000);
  const start = new Date(end.getTime() - (days - 1) * 24 * 3600 * 1000);
  return { startDate: jstDateString(start), endDate: jstDateString(end) };
}

export async function getGscTotals(
  days: 7 | 28,
): Promise<GscWindowTotals | null> {
  const sa = loadServiceAccount();
  if (!sa) return null;
  const token = await getAccessToken(sa);
  if (!token) return null;
  const { startDate, endDate } = windowFor(days);
  const rows = await gscQuery(token, { startDate, endDate });
  if (!rows) return null;
  const row = rows[0];
  return {
    clicks: row?.clicks ?? 0,
    impressions: row?.impressions ?? 0,
    ctr: row?.ctr ?? 0,
    position: row?.position ?? 0,
    windowStart: startDate,
    windowEnd: endDate,
  };
}

export async function getGscTop(
  dimension: "query" | "page",
  days: 7 | 28,
  rowLimit: number,
): Promise<GscTopRow[]> {
  const sa = loadServiceAccount();
  if (!sa) return [];
  const token = await getAccessToken(sa);
  if (!token) return [];
  const { startDate, endDate } = windowFor(days);
  const rows = await gscQuery(token, {
    startDate,
    endDate,
    dimensions: [dimension],
    rowLimit,
  });
  if (!rows) return [];
  return rows.map((r) => ({
    key: r.keys?.[0] ?? "",
    clicks: r.clicks ?? 0,
    impressions: r.impressions ?? 0,
    ctr: r.ctr ?? 0,
    position: r.position ?? 0,
  }));
}

// 监控大屏每 30 秒自动刷新，汇总结果在内存里缓存 10 分钟，避免反复打 GSC。
let summaryCache: { at: number; data: SearchConsoleSummary } | null = null;
const SUMMARY_TTL_MS = 10 * 60 * 1000;

export async function getSearchConsoleSummary(): Promise<SearchConsoleSummary> {
  const configured = isSearchConsoleConfigured();
  if (!configured) {
    return { configured: false, totals28: null, totals7: null, topQueries: [], topPages: [] };
  }
  if (summaryCache && Date.now() - summaryCache.at < SUMMARY_TTL_MS) {
    return summaryCache.data;
  }
  const [totals28, totals7, topQueries, topPages] = await Promise.all([
    getGscTotals(28),
    getGscTotals(7),
    getGscTop("query", 28, 10),
    getGscTop("page", 28, 10),
  ]);
  const data: SearchConsoleSummary = {
    configured: true,
    totals28,
    totals7,
    topQueries,
    topPages,
  };
  // 全部查询都失败时不缓存，让下一次访问有机会重试。
  if (totals28 || totals7 || topQueries.length || topPages.length) {
    summaryCache = { at: Date.now(), data };
  }
  return data;
}
