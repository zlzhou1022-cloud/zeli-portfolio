import { getTripById } from "@/lib/travel-data";
import { pageMetadata } from "@/lib/seo";
import { TravelPagination } from "@/components/travel-pagination";
import { ImageViewer } from "@/components/image-viewer"; 
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations, getLocale } from "next-intl/server";
// 💡 1. 引入我们刚写好的平滑滚动组件
import { ScrollLink } from "@/components/scroll-link";
// 照片评论（2026-12-05）：服务端读写（service role 不进浏览器）、
// 限流与地区解析全部照留言板口径。
import { supabaseAdmin } from "@/lib/supabase-admin";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { reportInfraFailure } from "@/lib/alert";
import { resolveIpRegion } from "@/lib/visits";
import { photoKeyFromSrc, isMissingTableError } from "@/lib/photo-comments";
import { PhotoComments } from "./photo-comments";
import { RateLimitToast } from "@/components/rate-limit-toast";

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL!,
  token: process.env.UPSTASH_REDIS_REST_TOKEN!,
  signal: () => AbortSignal.timeout(2500), // 硬超时，理由同 middleware
});
const commentLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(3, "1 m"),
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; locale: string }>;
}) {
  const { id, locale } = await params;
  const trip = getTripById(id);
  if (!trip) return {};
  const tTrips = await getTranslations({ locale, namespace: "Trips" });
  const tMeta = await getTranslations({ locale, namespace: "Metadata" });
  const title = tTrips(`${id}.title`);
  return pageMetadata({
    locale,
    path: `/travels/${id}`,
    title,
    description: tMeta("pages.tripDesc", { title, count: trip.photos.length }),
    image: trip.cover,
  });
}

export default async function TripDetailPage({
  params, 
  searchParams 
}: { 
  params: Promise<{ id: string, locale: string }>,
  searchParams: Promise<{ p?: string, cp?: string }> 
}) {
  const { id } = await params;
  const { p, cp } = await searchParams;
  
  const trip = getTripById(id);
  if (!trip) notFound();

  const t = await getTranslations("TripDetail");
  const tTrips = await getTranslations("Trips");
  const locale = await getLocale();
  const dateLocale = locale === 'cn' ? 'zh-CN' : locale === 'jp' ? 'ja-JP' : 'en-US';

  const currentPage = parseInt(p || "1");
  const totalPage = trip.photos.length;
  const currentPhoto = trip.photos[currentPage - 1];

  if (!currentPhoto) notFound();

  // --- 照片评论：按照片本体（photo_key）拉取，与页码解耦 ---
  const photoKey = photoKeyFromSrc(currentPhoto.src);
  const commentPageSize = 5;
  const commentPage = Math.max(1, parseInt(cp || "1") || 1);
  const cStart = (commentPage - 1) * commentPageSize;
  const cEnd = cStart + commentPageSize - 1;

  const { data: commentRows, count: commentCount, error: commentError } = await supabaseAdmin
    .from('photo_comments')
    .select('id,name,message,region,created_at', { count: 'exact' })
    .eq('trip_id', id)
    .eq('photo_key', photoKey)
    .eq('hidden', false)
    .order('created_at', { ascending: false })
    .range(cStart, cEnd);

  if (commentError && !isMissingTableError(commentError)) {
    await reportInfraFailure('photo-comments/supabase', commentError);
  }
  const comments = commentError ? [] : (commentRows ?? []);
  const totalCommentPages = Math.ceil((commentError ? 0 : commentCount || 0) / commentPageSize);

  // Server Action：发表照片评论（限流/地区/限长照留言板口径；
  // 注意不触发留言板的袴装解锁——那只认总留言板）
  async function addComment(formData: FormData) {
    'use server';

    const headersList = await headers();
    const ip = headersList.get("x-forwarded-for") ?? "127.0.0.1";
    let success = true;
    try {
      ({ success } = await commentLimit.limit(`ratelimit_api_${ip}`));
    } catch (err) {
      await reportInfraFailure('photo-comments/redis-ratelimit', err);
    }
    if (!success) {
      redirect(`/${locale}/travels/${id}?p=${currentPage}&error=ratelimit`);
    }

    const name = (formData.get('name') as string | null)?.trim().slice(0, 30);
    const message = (formData.get('message') as string | null)?.trim().slice(0, 500);
    if (!name || !message) return;

    const clientIp = ip.split(",")[0].trim();
    const region = await resolveIpRegion(clientIp);

    const { error: insertError } = await supabaseAdmin
      .from('photo_comments')
      .insert([{ trip_id: id, photo_key: photoKey, name, message, region }]);

    if (insertError) {
      if (!isMissingTableError(insertError)) {
        console.error("❌ 写入照片评论失败:", insertError.message);
        await reportInfraFailure('photo-comments/insert', insertError);
      }
      return;
    }

    revalidatePath(`/${locale}/travels/${id}`);
  }

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in duration-1000 mt-8 pb-32">
      <RateLimitToast />
      <div className="mb-8 px-4 lg:px-0">
        <Link href="/travels" className="inline-flex items-center gap-2 text-xs tracking-wider uppercase font-medium text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 transition-colors group">
          <svg className="w-3 h-3 group-hover:-translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
          </svg>
          {t("back")}
        </Link>
      </div>

      {/* 💡 手机端默认堆叠，电脑端分为左右两列 */}
      <div className="flex flex-col lg:flex-row gap-8 lg:gap-16 px-4 lg:px-0">
        
        <aside className="w-full lg:w-80 shrink-0">
          <div className="lg:sticky lg:top-24 border-b lg:border-b-0 lg:border-r border-stone-200 dark:border-stone-800 pb-8 lg:pb-0 lg:pr-8">
            
            <div className="mb-6">
              <h2 className="text-3xl font-serif text-stone-900 dark:text-stone-100 mb-2">{tTrips(`${id}.title`)}</h2>
              <p className="text-xs tracking-wider uppercase text-stone-500 dark:text-stone-400">
                {trip.date} • {totalPage} {t("photos")}
              </p>
            </div>
            
            {/* 💡 核心魔术区：手机端 flex-row 横滑，电脑端 flex-col 纵滑 */}
            <div className="flex flex-row lg:flex-col overflow-x-auto lg:overflow-y-auto gap-3 lg:gap-2 pb-2 lg:pb-0 snap-x snap-mandatory lg:max-h-[60vh] [&::-webkit-scrollbar]:hidden">
              {trip.photos.map((_, index) => {
                const pageNum = index + 1;
                const isActive = pageNum === currentPage;
                return (
                  <ScrollLink 
                    key={pageNum} 
                    href={`/travels/${id}?p=${pageNum}`} 
                    className={`snap-start shrink-0 w-56 lg:w-full block py-3 px-4 lg:px-3 lg:py-2 text-sm transition-all border-l-2 lg:border-l-2 ${
                      isActive 
                        ? "border-stone-900 dark:border-stone-100 bg-stone-50 dark:bg-stone-900/50 text-stone-900 dark:text-stone-100 font-medium" 
                        : "border-transparent text-stone-500 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700 hover:text-stone-900 dark:hover:text-stone-100 font-light"
                    }`}
                  >
                    <div className="flex items-baseline gap-2">
                      <span className="text-[10px] tracking-wider uppercase opacity-60">{String(pageNum).padStart(2, '0')}</span>
                      <span className="line-clamp-2">{tTrips(`${id}.photos.${pageNum}`)}</span>
                    </div>
                  </ScrollLink>
                );
              })}
            </div>
          </div>
        </aside>

        {/* 💡 3. 加入 id="photo-viewer" 和 scroll-mt-24 防遮挡 */}
        <main id="photo-viewer" className="flex-1 w-full min-w-0 flex flex-col scroll-mt-24">
          <section className="space-y-8">
            <ImageViewer src={currentPhoto.src} alt={tTrips(`${id}.photos.${currentPage}`)} />
            <div className="px-4 lg:px-0">
              <div className="border-l-2 border-stone-200 dark:border-stone-800 pl-6 mb-6">
                <p className="text-xl font-light text-stone-800 dark:text-stone-200 leading-relaxed">
                  {tTrips(`${id}.photos.${currentPage}`)}
                </p>
              </div>
              <p className="text-xs tracking-wider uppercase text-stone-400">
                {id.toUpperCase()} / {t("page")} {currentPage}
              </p>
            </div>
          </section>
          
          <div className="mt-12">
            <TravelPagination tripId={id} currentPage={currentPage} totalPage={totalPage} />
          </div>

          <PhotoComments
            tripId={id}
            photoIndex={currentPage}
            comments={comments}
            commentPage={commentPage}
            totalCommentPages={totalCommentPages}
            totalCount={commentError ? 0 : commentCount || 0}
            addComment={addComment}
            dateLocale={dateLocale}
          />
        </main>
        
      </div>
    </div>
  );
}