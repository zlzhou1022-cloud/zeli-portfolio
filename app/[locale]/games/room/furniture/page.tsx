import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { pageMetadata } from "@/lib/seo";
import { MuseFurnitureShop } from "@/components/muse-furniture-shop";
import { SaveCodeSection } from "@/components/save-code-section";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Furniture" });
  return pageMetadata({ locale, path: "/games/room/furniture", title: t("pageTitle"), description: t("pageDesc") });
}

// 小屋家具城（小屋玩法内的家具页，一期页面拆分 2026-12-05）：购买/逐件升级/
// 外观切换/装修基金领取从小屋场景页拆出，统一收口到这里。
export default function FurniturePage() {
  const tf = useTranslations("Furniture");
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
          {tf("backRoom")}
        </Link>
        <h1 className="text-4xl md:text-5xl font-serif text-stone-900 dark:text-stone-100 transition-colors mb-4 leading-[1.1]">
          {tf("pageTitle")}
        </h1>
        <p className="text-stone-600 dark:text-stone-400 leading-relaxed transition-colors font-light max-w-2xl">
          {tf("pageDesc")}
        </p>
      </header>

      <MuseFurnitureShop />

      <SaveCodeSection />
    </div>
  );
}
