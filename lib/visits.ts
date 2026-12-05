import { Redis } from "@upstash/redis";

// 访客 IP 记录与地理标注（2026-11-19 站长要求）：
// - middleware 在页面访问时把不同 IP 按 JST 日期存入 Redis 集合
//   （键 visits:ips:<YYYY-MM-DD>，8 天过期，天然形成近 7 天滚动窗口）；
// - 监控页读取时为每个 IP 补地理位置：国家 · 一级行政区（省/县/州）· 城市，
//   即 IP 定位能达到的「二级行政单位」精度；结果缓存 30 天，一个 IP 只查一次。
// 地理数据源：ipwho.is（免费、无需密钥）。查询失败缓存 1 天，避免反复打外部接口。
//
// 归属自动标注（2026-12-04 站长要求）：ipwho.is 返回里本来就带运营商信息
// （connection.asn / org / isp），据此给每个 IP 推测归属并贴标签：
// iCloud 专用代理出口 / VPN 出口 / 机房 IP / 住宅宽带。专用代理的判定以苹果
// 官方发布的出口清单为准（运行时拉取、聚合后缓存进 Redis，TTL 7 天）；
// 清单拉不到时跳过该规则，监控页照常打开（全链路 fail-open）。
// 注意：ASN / 运营商只能证明「网络归属」，证明不了访问者本人是谁，
// 所以所有标签措辞都带「疑似 / 可能」，未命中的不强行贴标签、只显示运营商名。

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL!,
  token: process.env.UPSTASH_REDIS_REST_TOKEN!,
  signal: () => AbortSignal.timeout(5000),
});

export interface IpGeo {
  country: string;
  region?: string;
  city?: string;
  asn?: number;
  org?: string;
  isp?: string;
}

export type IpBadgeTone = "relay" | "vpn" | "datacenter" | "residential";

export interface IpTag {
  label: string;
  tone: IpBadgeTone;
  reason: string;
}

export interface VisitEntry {
  ip: string;
  label: string; // 地理位置文案
  badge: string | null; // 归属标签（未分类为 null）
  badgeTone: IpBadgeTone | null;
  note: string; // 标签依据 / 运营商名（+ 出现天数统计）
}

export interface DayVisits {
  date: string; // YYYY-MM-DD (JST)
  entries: VisitEntry[];
}

const GEO_TTL_OK = 30 * 24 * 3600;
const GEO_TTL_FAIL = 24 * 3600;

export function jstDateString(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

// @upstash/redis 的 GET 会自动反序列化 JSON（见 quota.ts 的教训），两种形态都认。
function parseSnap<T>(raw: unknown): T | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
  return raw as T;
}

function isPrivateIp(ip: string): boolean {
  return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|::1$|fc|fd|fe80)/i.test(ip);
}

export function geoLabel(geo: IpGeo | null): string {
  if (!geo) return "位置未知";
  const parts = [geo.country, geo.region, geo.city].filter(
    (v, i, a) => v && a.indexOf(v) === i,
  );
  return parts.length ? parts.join(" · ") : "位置未知";
}

// 对外展示的运营商名：org 为「Private Customer」这类占位值时改用 isp。
export function operatorName(geo: IpGeo | null): string | null {
  if (!geo) return null;
  const org = geo.org?.trim();
  if (org && !/private customer/i.test(org)) return org;
  return geo.isp?.trim() || org || null;
}

async function lookupGeo(ip: string): Promise<IpGeo | null> {
  try {
    const res = await fetch("https://ipwho.is/" + encodeURIComponent(ip), {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      success?: boolean;
      country?: string;
      region?: string;
      city?: string;
      connection?: { asn?: number; org?: string; isp?: string };
    };
    if (!data.success || !data.country) return null;
    return {
      country: data.country,
      region: data.region,
      city: data.city,
      asn: data.connection?.asn,
      org: data.connection?.org,
      isp: data.connection?.isp,
    };
  } catch {
    return null;
  }
}

async function getGeo(ip: string): Promise<IpGeo | null> {
  if (isPrivateIp(ip)) return { country: "本地 / 内网" };
  // v2 键：v1 缓存里没有 asn/org/isp，换键让老条目自然过期、新查询带全字段。
  const key = "geo:v2:" + ip;
  try {
    const cached = parseSnap<IpGeo>(await redis.get(key));
    if (cached) return cached.country === "未知" ? null : cached;
  } catch {
    // 缓存读失败就直接查
  }
  const geo = await lookupGeo(ip);
  try {
    await redis.set(key, JSON.stringify(geo ?? { country: "未知" }), {
      ex: geo ? GEO_TTL_OK : GEO_TTL_FAIL,
    });
  } catch {
    // 缓存写失败不影响展示
  }
  return geo;
}

// 留言板用：把提交者 IP 解析成与监控页同口径的地区展示串
// （国家 · 一级行政区 · 城市，即 IP 定位的二级行政单位精度）。
// 只返回地区文字，原始 IP 不出这个函数；解析失败/未知一律返回 null，
// 调用方 fail-open（留言照常发布，只是不带地区）。
export async function resolveIpRegion(ip: string): Promise<string | null> {
  try {
    const geo = await getGeo(ip);
    if (!geo) return null;
    const label = geoLabel(geo);
    return label === "位置未知" ? null : label;
  } catch {
    return null;
  }
}

// ---------- IP / CIDR 运算（给苹果专用代理出口清单做成员判定） ----------

interface IpNum {
  version: 4 | 6;
  value: bigint;
}

interface IpRange {
  version: 4 | 6;
  start: bigint;
  end: bigint;
}

function ipToBigInt(rawIp: string): IpNum | null {
  let ip = rawIp.trim();
  // IPv4 映射的 IPv6（::ffff:1.2.3.4）按 IPv4 处理
  if (/^::ffff:/i.test(ip) && ip.includes(".")) ip = ip.slice(7);
  if (ip.includes(".")) {
    const parts = ip.split(".");
    if (parts.length !== 4) return null;
    let v = BigInt(0);
    for (const p of parts) {
      if (!/^\d{1,3}$/.test(p)) return null;
      const n = Number(p);
      if (n > 255) return null;
      v = (v << BigInt(8)) | BigInt(n);
    }
    return { version: 4, value: v };
  }
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const parseGroups = (s: string): number[] | null => {
    if (!s) return [];
    const out: number[] = [];
    for (const g of s.split(":")) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const left = parseGroups(halves[0]);
  const right = halves.length === 2 ? parseGroups(halves[1]) : [];
  if (left === null || right === null) return null;
  let groups: number[];
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }
  let v = BigInt(0);
  for (const g of groups) v = (v << BigInt(16)) | BigInt(g);
  return { version: 6, value: v };
}

function cidrToRange(cidr: string): IpRange | null {
  const [addr, prefixStr] = cidr.split("/");
  const parsed = ipToBigInt(addr ?? "");
  if (!parsed) return null;
  const bits = parsed.version === 4 ? 32 : 128;
  const prefix = prefixStr === undefined ? bits : Number(prefixStr);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits) return null;
  const hostBits = BigInt(bits - prefix);
  const start = (parsed.value >> hostBits) << hostBits;
  const end = start + (BigInt(1) << hostBits) - BigInt(1);
  return { version: parsed.version, start, end };
}

function bigIntToIp(version: 4 | 6, value: bigint): string {
  if (version === 4) {
    const parts: number[] = [];
    for (let i = 3; i >= 0; i--) parts.push(Number((value >> BigInt(i * 8)) & BigInt(0xff)));
    return parts.join(".");
  }
  const groups: string[] = [];
  for (let i = 7; i >= 0; i--) groups.push(((value >> BigInt(i * 16)) & BigInt(0xffff)).toString(16));
  return groups.join(":");
}

function rangeToCidrStrings(version: 4 | 6, start: bigint, end: bigint): string[] {
  const bits = version === 4 ? BigInt(32) : BigInt(128);
  const out: string[] = [];
  let s = start;
  while (s <= end) {
    let maxSize = s === BigInt(0) ? BigInt(1) << bits : s & -s; // 对齐允许的最大块
    const remaining = end - s + BigInt(1);
    while (maxSize > remaining) maxSize >>= BigInt(1);
    const prefix = bits - BigInt(maxSize.toString(2).length - 1);
    out.push(`${bigIntToIp(version, s)}/${prefix}`);
    s += maxSize;
  }
  return out;
}

// 苹果 CSV（每行 CIDR,国家,地区,城市）→ 聚合后的 CIDR 列表。
// 原始约 28.5 万行，区间合并后只剩约 1.4 万条（约 300KB），才放得进 Redis。
export function aggregateRelayCidrs(csvText: string): string[] {
  const byVersion = new Map<4 | 6, IpRange[]>();
  for (const line of csvText.split("\n")) {
    const cidr = line.split(",", 1)[0]?.trim();
    if (!cidr) continue;
    const r = cidrToRange(cidr);
    if (!r) continue;
    const arr = byVersion.get(r.version) ?? [];
    arr.push(r);
    byVersion.set(r.version, arr);
  }
  const out: string[] = [];
  for (const [version, ranges] of byVersion) {
    ranges.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    const merged: IpRange[] = [];
    for (const r of ranges) {
      const last = merged[merged.length - 1];
      if (last && r.start <= last.end + BigInt(1)) {
        if (r.end > last.end) last.end = r.end;
      } else {
        merged.push({ ...r });
      }
    }
    for (const m of merged) out.push(...rangeToCidrStrings(version, m.start, m.end));
  }
  return out;
}

export interface RelayIndex {
  v4: IpRange[];
  v6: IpRange[];
}

export function buildRelayIndex(cidrs: string[]): RelayIndex {
  const idx: RelayIndex = { v4: [], v6: [] };
  for (const c of cidrs) {
    const r = cidrToRange(c);
    if (r) (r.version === 4 ? idx.v4 : idx.v6).push(r);
  }
  const byStart = (a: IpRange, b: IpRange) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
  idx.v4.sort(byStart);
  idx.v6.sort(byStart);
  return idx;
}

export function ipInRelayIndex(ip: string, idx: RelayIndex): boolean {
  const parsed = ipToBigInt(ip);
  if (!parsed) return false;
  const arr = parsed.version === 4 ? idx.v4 : idx.v6;
  let lo = 0;
  let hi = arr.length - 1;
  let cand: IpRange | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].start <= parsed.value) {
      cand = arr[mid];
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return cand !== null && parsed.value <= cand.end;
}

// ---------- 苹果专用代理出口清单：Redis 缓存（7 天）+ 进程内缓存（1 小时） ----------

const RELAY_REDIS_KEY = "relay:egress-cidrs:v1";
const RELAY_TTL = 7 * 24 * 3600;
const RELAY_MEMO_TTL = 3600 * 1000;
let relayMemo: { index: RelayIndex; at: number } | null = null;

async function getRelayIndex(): Promise<RelayIndex | null> {
  if (relayMemo && Date.now() - relayMemo.at < RELAY_MEMO_TTL) return relayMemo.index;
  try {
    const cached = parseSnap<string[]>(await redis.get(RELAY_REDIS_KEY));
    if (Array.isArray(cached) && cached.length > 0) {
      const index = buildRelayIndex(cached);
      relayMemo = { index, at: Date.now() };
      return index;
    }
  } catch {
    // 缓存读失败就走拉取
  }
  try {
    const res = await fetch("https://mask-api.icloud.com/egress-ip-ranges.csv", {
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const cidrs = aggregateRelayCidrs(await res.text());
    if (cidrs.length === 0) return null;
    try {
      await redis.set(RELAY_REDIS_KEY, JSON.stringify(cidrs), { ex: RELAY_TTL });
    } catch {
      // 缓存写失败不影响本次判定
    }
    const index = buildRelayIndex(cidrs);
    relayMemo = { index, at: Date.now() };
    return index;
  } catch {
    return null; // 拉取失败：跳过专用代理规则，监控页照常
  }
}

// ---------- 归属分类 ----------

// 云厂商 / 主机商 ASN：16509/14618=Amazon、15169=Google、8075=Microsoft、199524=G-Core
const DATACENTER_ASNS = new Set([16509, 14618, 15169, 8075, 199524]);
const DATACENTER_KEYWORDS = [
  "amazon", "google", "microsoft", "azure", "g-core", "gcore",
  "hosting", "datacenter", "data center", "digitalocean", "ovh",
  "hetzner", "linode", "vultr", "alibaba", "tencent",
];
// 消费级 ISP（住宅宽带）：日本为主 + 海外主要运营商，按 org/isp 小写子串匹配。
// 注意与机房规则的先后：住宅在前——如「Google Fiber」应算住宅而非机房。
const RESIDENTIAL_KEYWORDS = [
  // 日本
  "jcom", "j:com", "jupiter telecommunications", "ntt", "ocn", "plala",
  "softbank", "kddi", "so-net", "biglobe", "eonet", "optage", "k-opticom",
  "asahi net", "nifty", "nuro", "uq communications", "rakuten mobile",
  "itscom", "qtnet", "stnet", "mega egg", "pikara",
  // 海外主要消费级 ISP
  "comcast", "charter communications", "spectrum", "verizon", "at&t",
  "cox communications", "deutsche telekom", "orange", "british telecom",
  "virgin media", "china telecom", "china unicom", "china mobile",
  "korea telecom", "sk broadband", "lg uplus", "google fiber",
];

export function classifyIp(ip: string, geo: IpGeo | null, relay: RelayIndex | null): IpTag | null {
  if (isPrivateIp(ip)) return null;
  const op = operatorName(geo);
  const text = `${geo?.org ?? ""} ${geo?.isp ?? ""}`.toLowerCase();
  const asn = geo?.asn;

  // 1. iCloud 专用代理：命中苹果官方出口清单
  if (relay && ipInRelayIndex(ip, relay)) {
    return {
      label: "iCloud 专用代理出口",
      tone: "relay",
      reason: `在苹果专用代理出口清单内${op ? ` · 运营商 ${op}` : ""} · 背后可能是真人`,
    };
  }
  // 2. 兜底判断：Cloudflare / Fastly 是苹果专用代理的运营方，它们的地址段出现在
  //    访客侧（本站不在其 CDN 后面）基本只能是代理出口；但苹果公开清单并不全
  //    （如 Cloudflare 的 104.29.*、Fastly 的 87.81.* 未收录），故只标「疑似」。
  if (asn === 13335 || text.includes("cloudflare") || text.includes("fastly")) {
    return {
      label: "疑似 iCloud 专用代理出口",
      tone: "relay",
      reason: `运营商 ${op ?? "Cloudflare / Fastly"} 的代理网段（未见于苹果公开清单） · 背后可能是真人`,
    };
  }
  // 3. VPN 出口：ASN 9009 = M247（VPN 服务商常用网段），或名称含 VPN
  if (asn === 9009 || text.includes("vpn") || text.includes("m247")) {
    return {
      label: "VPN 出口，疑似代理",
      tone: "vpn",
      reason: `运营商 ${op ?? "未知"}${asn === 9009 ? "（M247，VPN 服务商网段）" : ""}`,
    };
  }
  // 4. 住宅宽带
  if (RESIDENTIAL_KEYWORDS.some((k) => text.includes(k))) {
    return {
      label: "住宅宽带，疑似真人",
      tone: "residential",
      reason: `运营商 ${op ?? "未知"}`,
    };
  }
  // 5. 机房 / 云厂商
  if ((asn !== undefined && DATACENTER_ASNS.has(asn)) || DATACENTER_KEYWORDS.some((k) => text.includes(k))) {
    return {
      label: "机房 IP，疑似自动程序",
      tone: "datacenter",
      reason: `运营商 ${op ?? "未知"} · 云 / 主机商网段`,
    };
  }
  return null;
}

// 单日条目构建（监控页与日报内部接口共用同一口径）：地理标签、归属分类、
// 备注（运营商名 + 出现天数）全部在此生成，保证两处展示永不漂移。
function buildEntries(
  members: string[],
  dayCount: Map<string, number>,
  geoByIp: Map<string, IpGeo | null>,
  relayIndex: RelayIndex | null,
): VisitEntry[] {
  return members
    .slice()
    .sort()
    .map((ip) => {
      const geo = geoByIp.get(ip) ?? null;
      const tag = classifyIp(ip, geo, relayIndex);
      const n = dayCount.get(ip) ?? 0;
      const base = tag ? tag.reason : operatorName(geo);
      const note = [base, n >= 3 ? `7 天内出现 ${n} 天` : null]
        .filter(Boolean)
        .join(" · ");
      return {
        ip,
        label: geoLabel(geo),
        badge: tag?.label ?? null,
        badgeTone: tag?.tone ?? null,
        note,
      };
    });
}

// 指定 JST 日期的访客列表（日报 Lambda 经内部接口调用，口径与监控页一致）。
export async function getDayVisits(date: string): Promise<DayVisits> {
  let members: string[] = [];
  try {
    members = (await redis.smembers("visits:ips:" + date)) ?? [];
  } catch (err) {
    console.error("[visits] read day set failed:", date, err);
  }
  const dayCount = new Map<string, number>();
  for (const ip of members) dayCount.set(ip, 1);
  const geoByIp = new Map<string, IpGeo | null>();
  const relayIndex = await getRelayIndex().catch(() => null);
  await Promise.all(
    members.map(async (ip) => {
      geoByIp.set(ip, await getGeo(ip));
    }),
  );
  return { date, entries: buildEntries(members, dayCount, geoByIp, relayIndex) };
}

// 近 N 天（JST）的访客 IP 列表，新日期在前；含每天的不同 IP 数与跨天去重总数。
export async function getRecentVisits(days: number = 7): Promise<{
  days: DayVisits[];
  todayCount: number;
  uniqueTotal: number;
}> {
  const dates: string[] = [];
  for (let i = 0; i < days; i++) {
    dates.push(jstDateString(new Date(Date.now() - i * 24 * 3600 * 1000)));
  }
  const perDay: string[][] = [];
  const allIps = new Set<string>();
  for (const date of dates) {
    let members: string[] = [];
    try {
      members = (await redis.smembers("visits:ips:" + date)) ?? [];
    } catch (err) {
      console.error("[visits] read day set failed:", date, err);
    }
    perDay.push(members);
    for (const ip of members) allIps.add(ip);
  }
  const dayCount = new Map<string, number>();
  for (const members of perDay) {
    for (const ip of members) dayCount.set(ip, (dayCount.get(ip) ?? 0) + 1);
  }
  const geoByIp = new Map<string, IpGeo | null>();
  const relayIndex = await getRelayIndex().catch(() => null);
  await Promise.all(
    [...allIps].map(async (ip) => {
      geoByIp.set(ip, await getGeo(ip));
    }),
  );
  const dayVisits: DayVisits[] = dates.map((date, i) => ({
    date,
    entries: buildEntries(perDay[i], dayCount, geoByIp, relayIndex),
  }));
  return {
    days: dayVisits,
    todayCount: perDay[0]?.length ?? 0,
    uniqueTotal: allIps.size,
  };
}
