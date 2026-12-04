import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "@/app/globals.css"; 
import { ThemeProvider } from "@/components/providers";
import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";
import { LanguageSwitcher } from "@/components/language-switcher";

import {NextIntlClientProvider} from 'next-intl';
import {getMessages, getTranslations} from 'next-intl/server';
import {routing} from '@/i18n/routing';
import {notFound} from 'next/navigation';

// 💡 1. 引入 Redis 和 聊天机器人组件
import { Redis } from "@upstash/redis";
import { reportInfraFailure } from "@/lib/alert";
import { ChatBot } from "@/components/chat-bot";
import HomeFooter from "@/components/home-footer";
import { LingMascot } from "@/components/ling-mascot";
import { LingGame } from "@/components/ling-game";
import { OwnerModeBadge } from "@/components/owner-mode-badge";
import { CustomCursor } from "@/components/custom-cursor";
import { ScrollProgress } from "@/components/scroll-progress";
import { AnimatedBackground } from "@/components/animated-background";
import type { Viewport } from 'next';

const inter = Inter({ subsets: ["latin"] });

// SEO（2026-11-18）：标题/描述带站长姓名三形态（周澤立 / Zeli Zhou），供搜索引擎按名检索；
// 另在 body 注入 Person 结构化数据（JSON-LD），只含已公开信息。
const SITE_URL = "https://zeli-portfolio.vercel.app";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Metadata" });
  return {
    metadataBase: new URL(SITE_URL),
    title: t("title"),
    description: t("description"),
    authors: [{ name: "Zeli Zhou" }],
    keywords: ["周澤立", "周泽立", "Zeli Zhou", "ZHOU ZELI"],
    // Google Search Console 所有权验证（2026-12-05）：全站 <head> 输出该 meta
    verification: { google: "wazHUWcpZ2qrnT_x0dvM2Qlc8qkI2ZmcUU9jUFg4lac" },
    alternates: {
      canonical: `/${locale}`,
      languages: { "zh-CN": "/cn", ja: "/jp", en: "/en", "x-default": "/cn" },
    },
    openGraph: {
      title: t("title"),
      description: t("description"),
      url: `/${locale}`,
      siteName: "Zeli Zhou",
      type: "website",
      // 分享图（2026-12-05）：暂用慕斯默认形象图，见 lib/seo.ts 的 OG_IMAGE 说明
      images: [{ url: "/muse-pet/present.webp" }],
    },
    twitter: {
      card: "summary_large_image",
      title: t("title"),
      description: t("description"),
      images: ["/muse-pet/present.webp"],
    },
  };
}

const PERSON_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "Person",
  name: "Zeli Zhou",
  alternateName: ["周澤立", "周泽立", "ZHOU ZELI"],
  url: `${SITE_URL}/`,
  jobTitle: "Consultant / Data Scientist",
  worksFor: { "@type": "Organization", name: "Mitsubishi Research Institute" },
  alumniOf: { "@type": "CollegeOrUniversity", name: "University of Tokyo" },
  address: { "@type": "PostalAddress", addressLocality: "Yokohama", addressCountry: "JP" },
  sameAs: [
    "https://www.linkedin.com/in/澤立-周-758a9a227",
    "https://github.com/zlzhou1022-cloud",
  ],
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default async function LocaleLayout({
  children,
  params
}: {
  children: React.ReactNode;
  params: Promise<{locale: string}>;
}) {
  const {locale} = await params;

  if (!routing.locales.includes(locale as typeof routing.locales[number])) {
    notFound();
  }

  const messages = await getMessages();

  // 💡 2. 在服务端检查今日全局配额（新建 session 数超过 50）
  // 容错：Redis 不可用时按「配额未满」降级渲染并告警——这里是全站布局，
  // 一次未捕获的异常就会让每个页面 500，绝不能让配额检查成为单点故障。
  let isQuotaFull = false;
  try {
    const redis = new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL!,
      token: process.env.UPSTASH_REDIS_REST_TOKEN!,
      signal: () => AbortSignal.timeout(2500), // 硬超时，理由同 middleware
    });
    const today = new Date().toISOString().split('T')[0];
    const globalQuota = await redis.get<number>(`chat_new_sessions:${today}`) ?? 0;
    isQuotaFull = globalQuota >= 50;
  } catch (err) {
    await reportInfraFailure('layout/redis-quota', err);
  }

  return (
    <html lang={locale} suppressHydrationWarning>
      {/* 建议给 body 也加上 suppressHydrationWarning，防止因为插件注入导致的类名不匹配警告 */}
      <body className={`${inter.className} antialiased min-h-screen flex flex-col`} suppressHydrationWarning>
        
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(PERSON_JSON_LD) }}
        />
        {/* 1. 把 ThemeProvider 放在最外层，并补齐暗黑模式的属性 */}
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          
          {/* 2. 把多语言 Provider 放在里面 */}
          <NextIntlClientProvider messages={messages}>
            
            {/* 动态背景 */}
            <AnimatedBackground />
            
            {/* 自定义光标 */}
            <CustomCursor />
            
            {/* 滚动进度条 */}
            <ScrollProgress />
            
            {/* 顶部导航栏 */}
            <header className="border-b border-stone-200 dark:border-stone-800 bg-white/90 dark:bg-stone-950/90 backdrop-blur-md sticky top-0 z-50 transition-colors">
              <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
                <Link href="/" className="text-xl font-serif tracking-tight hover:opacity-70 transition-opacity text-stone-900 dark:text-stone-100">
                  Zeli
                </Link>
                
                <div className="flex items-center gap-2">
                  <LanguageSwitcher />
                  <ThemeToggle />
                </div>
              </div>
            </header>

            {/* 主内容区 */}
            <main className="flex-1 max-w-6xl mx-auto px-6 py-12 w-full">
              {children}
            </main>

            {/* 全站页脚（2026-12-05 由首页提升到 layout：版权声明全站可见） */}
            <div className="max-w-6xl mx-auto px-6 w-full pb-8">
              <HomeFooter />
            </div>

            {/* 💡 3. 将聊天机器人挂载到全局，放在 Providers 内部以支持暗黑模式等 */}
            <ChatBot isQuotaFull={isQuotaFull} />
            <LingMascot />
            <LingGame />
            <OwnerModeBadge />

          </NextIntlClientProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}