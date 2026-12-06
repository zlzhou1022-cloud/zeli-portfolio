"use client";

import { useRef } from "react";
import { Link } from "@/i18n/routing";
import { useTranslations } from "next-intl";

// 照片评论区（2026-12-05）：挂在每张照片底下，机制仿总留言板——
// 署名 + 内容、服务端限流与地区解析、5 页滑动窗口分页。
// 布局顺序（2026-12-06 对调定版）：标题 → 已有评论 → 评论分页 → 发表框（沉底）；
// 发表框上方恒隔 40px（分页在时由其 mt-10 提供、无分页时同值，不许忽大忽小）。
// 注意：这里绝不调用留言板的发帖标记——袴装解锁只认总留言板发帖，
// 照片评论不触发（站长口径；audit §8 有守卫盯着这一点）。

export interface PhotoCommentItem {
  id: string;
  name: string;
  message: string;
  region: string | null;
  created_at: string;
}

interface PhotoCommentsProps {
  tripId: string;
  photoIndex: number;
  comments: PhotoCommentItem[];
  commentPage: number;
  totalCommentPages: number;
  totalCount: number;
  addComment: (formData: FormData) => void;
  dateLocale: string;
}

export function PhotoComments({
  tripId,
  photoIndex,
  comments,
  commentPage,
  totalCommentPages,
  totalCount,
  addComment,
  dateLocale,
}: PhotoCommentsProps) {
  const t = useTranslations("PhotoComments");
  const formRef = useRef<HTMLFormElement>(null);

  const pageHref = (n: number) => `/travels/${tripId}?p=${photoIndex}&cp=${n}#photo-comments`;

  const getPageNumbers = () => {
    const pages = [];
    const start = Math.max(1, Math.min(commentPage - 2, totalCommentPages - 4));
    const end = Math.min(totalCommentPages, start + 4);
    for (let i = start; i <= end; i++) pages.push(i);
    return pages;
  };

  return (
    <section id="photo-comments" className="mt-8 scroll-mt-24">
      <div className="flex items-baseline justify-between mb-8">
        <h2 className="text-xs tracking-[0.2em] uppercase text-stone-400 dark:text-stone-500 font-medium">
          {t("title")}
        </h2>
        {totalCount > 0 && (
          <span className="text-xs text-stone-400 dark:text-stone-500">{t("count", { count: totalCount })}</span>
        )}
      </div>

      {comments.length === 0 ? (
        <p className="text-stone-500 dark:text-stone-400 italic font-light text-sm py-10 text-center">{t("empty")}</p>
      ) : (
        <div className={totalCommentPages > 1 ? "space-y-1 mb-10" : "space-y-1"}>
          {comments.map((c) => (
            <div key={c.id} className="border-b border-stone-200 dark:border-stone-800 py-6 px-4 -mx-4">
              <div className="flex items-start gap-3 mb-3">
                <div className="w-9 h-9 border border-stone-200 dark:border-stone-800 flex items-center justify-center text-stone-900 dark:text-stone-100 font-serif shrink-0">
                  {c.name.charAt(0).toUpperCase()}
                </div>
                <div>
                  <div className="font-medium text-stone-900 dark:text-stone-100 text-sm">{c.name}</div>
                  <div className="text-[10px] tracking-wider uppercase text-stone-400 dark:text-stone-500 mt-0.5">
                    {new Date(c.created_at).toLocaleDateString(dateLocale, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </div>
                  {c.region && (
                    <div className="text-[10px] tracking-wider text-stone-400 dark:text-stone-500 mt-0.5">{c.region}</div>
                  )}
                </div>
              </div>
              <p className="text-stone-700 dark:text-stone-300 leading-relaxed whitespace-pre-wrap font-light text-sm">{c.message}</p>
            </div>
          ))}
        </div>
      )}

      {totalCommentPages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Link
            href={pageHref(Math.max(1, commentPage - 1))}
            className={`px-3 py-1.5 text-xs tracking-wider uppercase font-medium transition-colors border border-stone-200 dark:border-stone-800 ${commentPage === 1 ? "pointer-events-none opacity-30" : "hover:border-stone-400 dark:hover:border-stone-600"}`}
          >
            ← {t("prev")}
          </Link>
          {getPageNumbers().map((num) => (
            <Link
              key={num}
              href={pageHref(num)}
              className={`w-9 h-9 flex items-center justify-center text-xs font-medium transition-all border ${
                num === commentPage
                  ? "bg-stone-900 dark:bg-stone-100 text-stone-50 dark:text-stone-900 border-stone-900 dark:border-stone-100"
                  : "border-stone-200 dark:border-stone-800 hover:border-stone-400 dark:hover:border-stone-600"
              }`}
            >
              {num}
            </Link>
          ))}
          <Link
            href={pageHref(Math.min(totalCommentPages, commentPage + 1))}
            className={`px-3 py-1.5 text-xs tracking-wider uppercase font-medium transition-colors border border-stone-200 dark:border-stone-800 ${commentPage === totalCommentPages ? "pointer-events-none opacity-30" : "hover:border-stone-400 dark:hover:border-stone-600"}`}
          >
            {t("next")} →
          </Link>
        </div>
      )}

      <div className="border border-stone-200 dark:border-stone-800 p-6 md:p-8 mt-10 bg-white dark:bg-stone-950 transition-colors">
        <h3 className="text-base font-serif text-stone-900 dark:text-stone-100 mb-5 pb-4 border-b border-stone-200 dark:border-stone-800">
          {t("formTitle")}
        </h3>
        <form
          ref={formRef}
          action={(formData) => {
            addComment(formData);
            formRef.current?.reset();
          }}
          className="space-y-4"
        >
          <input
            required
            name="name"
            type="text"
            maxLength={30}
            placeholder={t("namePlaceholder")}
            className="w-full md:w-1/2 px-4 py-2.5 bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 text-stone-900 dark:text-stone-100 placeholder-stone-400 focus:outline-none focus:border-stone-400 dark:focus:border-stone-600 transition-colors font-light text-sm"
          />
          <textarea
            required
            name="message"
            maxLength={500}
            placeholder={t("messagePlaceholder")}
            rows={3}
            className="w-full px-4 py-2.5 bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 text-stone-900 dark:text-stone-100 placeholder-stone-400 focus:outline-none focus:border-stone-400 dark:focus:border-stone-600 resize-none transition-colors font-light text-sm leading-relaxed"
          />
          <button
            type="submit"
            className="px-6 py-2.5 bg-stone-900 dark:bg-stone-100 text-stone-50 dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-200 transition-colors text-xs tracking-wider uppercase font-medium cursor-pointer"
          >
            {t("submit")}
          </button>
        </form>
      </div>
    </section>
  );
}
