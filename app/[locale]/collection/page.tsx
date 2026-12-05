import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { pageMetadata } from "@/lib/seo";
import { MuseCollection } from "@/components/muse-collection";
import { SaveCodeSection } from "@/components/save-code-section";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Collection" });
  return pageMetadata({ locale, path: "/collection", title: t("pageTitle"), description: t("pageDesc") });
}

// 收藏图鉴（合并图鉴，一期页面拆分 2026-12-05）：家具 16 格 + 服装 6 格，
// 点亮规则与解锁文案都由 lib/room.ts / lib/outfit.ts 的数据现场生成。
export default function CollectionPage() {
  const tc = useTranslations("Collection");
  const locale = useLocale();

  return (
    <div className="max-w-5xl mx-auto animate-in fade-in duration-1000 mt-8 mb-32">
      <header className="border-b border-stone-200 dark:border-stone-800 pb-12 mb-12">
        <Link
          href={`/${locale}/games/room`}
          className="inline-flex items-center gap-2 text-xs tracking-wider uppercase font-medium text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 transition-colors group mb-8"
        >
          <svg className="w-3 h-3 group-hover:-translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
          </svg>
          {tc("backRoom")}
        </Link>
        <h1 className="text-4xl md:text-5xl font-serif text-stone-900 dark:text-stone-100 transition-colors mb-4 leading-[1.1]">
          {tc("pageTitle")}
        </h1>
        <p className="text-stone-600 dark:text-stone-400 leading-relaxed transition-colors font-light max-w-2xl">
          {tc("pageDesc")}
        </p>
      </header>

      <MuseCollection />

      <SaveCodeSection />
    </div>
  );
}
