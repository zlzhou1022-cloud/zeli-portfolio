import type { MetadataRoute } from "next";

// 爬虫规则（2026-11-18，2026-12-05 补 /admin）：公开页面放行；API 与后台禁止抓取。
// 后台同时有页面级 noindex（app/admin/layout.tsx）双保险。
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api", "/admin"],
      },
    ],
    sitemap: "https://zeli-portfolio.vercel.app/sitemap.xml",
  };
}
