import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { pageMetadata } from "@/lib/seo";
import { MuseWardrobe } from "@/components/muse-wardrobe";
import { SaveCodeSection } from "@/components/save-code-section";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Wardrobe" });
  return pageMetadata({ locale, path: "/wardrobe", title: t("pageTitle"), description: t("pageDesc") });
}

// 慕斯的衣橱（全站页，一期页面拆分 2026-12-05）：服装靠全站玩法解锁，
// 展示与换装统一收口到这里；桌宠气泡的「换装」按钮只跳转到本页。
export default function WardrobePage() {
  const tw = useTranslations("Wardrobe");
  const locale = useLocale();

  return (
    <div className="max-w-5xl mx-auto animate-in fade-in duration-1000 mt-8 mb-32">
      <header className="border-b border-stone-200 dark:border-stone-800 pb-12 mb-12">
        <Link
          href={`/${locale}`}
          className="inline-flex items-center gap-2 text-xs tracking-wider uppercase font-medium text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 transition-colors group mb-8"
        >
          <svg className="w-3 h-3 group-hover:-translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
          </svg>
          {tw("backHome")}
        </Link>
        <h1 className="text-4xl md:text-5xl font-serif text-stone-900 dark:text-stone-100 transition-colors mb-4 leading-[1.1]">
          {tw("pageTitle")}
        </h1>
        <p className="text-stone-600 dark:text-stone-400 leading-relaxed transition-colors font-light max-w-2xl">
          {tw("pageDesc")}
        </p>
      </header>

      <MuseWardrobe />

      <SaveCodeSection />
    </div>
  );
}
