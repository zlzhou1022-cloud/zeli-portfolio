import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { pageMetadata } from "@/lib/seo";
import { MuseSeedShop } from "@/components/muse-seed-shop";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Garden" });
  return pageMetadata({ locale, path: "/games/garden/shop", title: t("shopPageTitle"), description: t("shopPageDesc") });
}

// 种子商店（2026-12-05 花园改造）：买种子从花园主页拆出成专属页，
// 价格/稀有度/季节窗口的数据全在 lib/garden.ts。
export default function SeedShopPage() {
  const t = useTranslations("Garden");
  const locale = useLocale();

  return (
    <div className="max-w-5xl mx-auto animate-in fade-in duration-1000 mt-8 mb-32">
      <header className="border-b border-stone-200 dark:border-stone-800 pb-12 mb-12">
        <Link
          href={`/${locale}/games/garden`}
          className="inline-flex items-center gap-2 text-xs tracking-wider uppercase font-medium text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 transition-colors group mb-8"
        >
          <svg className="w-3 h-3 group-hover:-translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
          </svg>
          {t("backGarden")}
        </Link>
        <h1 className="text-4xl md:text-5xl font-serif text-stone-900 dark:text-stone-100 transition-colors mb-4 leading-[1.1]">
          {t("shopPageTitle")}
        </h1>
        <p className="text-stone-600 dark:text-stone-400 leading-relaxed transition-colors font-light max-w-2xl">
          {t("shopPageDesc")}
        </p>
      </header>

      <MuseSeedShop />
    </div>
  );
}
