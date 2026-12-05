import type { Metadata } from "next";

// SEO 基础（2026-12-05 补齐）：各公开页面统一用这个 helper 生成 metadata，
// 保证每页都有自己的 canonical + 三语 hreflang + OGP + Twitter Card，
// 不再全站共用 layout 的首页 canonical（子页面曾被错误地规范化到首页）。
export const SITE_URL = "https://zeli-portfolio.vercel.app";

// 默认分享图：站内暂无 1200×630 专用 OG 图，先用慕斯默认装的 present 姿势图
// （public/muse-pet/present.webp，427×560）。以后有专用 OG 图换这一行即可。
export const OG_IMAGE = "/muse-pet/present.webp";

const SITE_NAME: Record<string, string> = {
  cn: "周泽立 Zeli Zhou",
  jp: "周 澤立 Zeli Zhou",
  en: "Zeli Zhou",
};

const LOCALE_PATHS = ["cn", "jp", "en"] as const;

export function pageMetadata({
  locale,
  path,
  title,
  description,
  image,
}: {
  locale: string;
  /** 不含语言前缀的路径，如 "/profile"、"/travels/tohoku-feb-2026" */
  path: string;
  /** 页面名（不含站名后缀，helper 会拼） */
  title: string;
  description: string;
  /** 分享图，缺省用慕斯默认形象图；相册详情页传封面图 */
  image?: string;
}): Metadata {
  const fullTitle = `${title} | ${SITE_NAME[locale] ?? SITE_NAME.en}`;
  const img = image ?? OG_IMAGE;
  return {
    title: fullTitle,
    description,
    alternates: {
      canonical: `/${locale}${path}`,
      languages: {
        "zh-CN": `/cn${path}`,
        ja: `/jp${path}`,
        en: `/en${path}`,
        "x-default": `/cn${path}`,
      },
    },
    openGraph: {
      title: fullTitle,
      description,
      url: `/${locale}${path}`,
      siteName: "Zeli Zhou",
      type: "website",
      images: [{ url: img }],
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
      images: [img],
    },
  };
}

export { LOCALE_PATHS };
