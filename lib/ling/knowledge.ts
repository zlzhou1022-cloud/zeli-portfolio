import { getAllProjects } from "@/lib/lab-data";
import { getAllTrips } from "@/lib/travel-data";
import { getPrefecture } from "@/lib/prefectures";
import cnMessages from "@/messages/cn.json";
import jpMessages from "@/messages/jp.json";
import enMessages from "@/messages/en.json";

export type LingLocale = "cn" | "jp" | "en";

export const LING_LOCALES: LingLocale[] = ["cn", "jp", "en"];

export function isLingLocale(v: unknown): v is LingLocale {
  return v === "cn" || v === "jp" || v === "en";
}

// 披露白名单（硬约束）：本文件只读取 messages/{cn,jp,en}.json 的
// Home / ProfilePage / Projects / Trips 四个命名空间，以及
// lib/lab-data.ts、lib/travel-data.ts 的结构字段。
// 不得引入其他数据源（所属本部、出向安排、客户名称等一律不在白名单内）。
type MessagesShape = typeof cnMessages;

const MESSAGES: Record<LingLocale, MessagesShape> = {
  cn: cnMessages as MessagesShape,
  jp: jpMessages as unknown as MessagesShape,
  en: enMessages as unknown as MessagesShape,
};

const HEADINGS: Record<
  LingLocale,
  { author: string; career: string; education: string; projects: string; trips: string; pages: string; thesis: string; photosUnit: string }
> = {
  cn: { author: "作者", career: "职业经历", education: "教育背景", projects: "实验室项目", trips: "旅行游记", pages: "站内页面", thesis: "毕业论文", photosUnit: "张照片" },
  jp: { author: "著者", career: "職務経歴", education: "学歴", projects: "ラボのプロジェクト", trips: "旅行記", pages: "サイト内のページ", thesis: "論文", photosUnit: "枚の写真" },
  en: { author: "Author", career: "Career", education: "Education", projects: "Lab Projects", trips: "Travel Stories", pages: "Site Pages", thesis: "Thesis", photosUnit: "photos" },
};

// 站内各页面的真实内容（站长 2026-11-19 追加）：此前事实区没有小屋/花园等页面的
// 内容，模型被问「小屋里有什么」时凭空编了留言、相册精选、小工具。介绍页面内容
// 只能以这里为准（提示词边界一节有硬约束）。页面功能变了记得同步改这里。
const PAGE_CONTENTS: Record<LingLocale, string[]> = {
  cn: [
    "首页：自我介绍与各栏目入口",
    "个人主页：教育背景与职场履历",
    "实验室与插件：工程小实验与工具（条目见「实验室项目」）",
    "留言板：访客留言的地方",
    "小游戏专区：向上冲、看图猜县、慕斯的小屋、慕斯的花园",
    "向上冲（Muse Dash）：带慕斯向上跑、收集数据、躲病毒",
    "看图猜县：看旅行照片猜拍摄县的问答游戏",
    "慕斯的小屋：慕斯住的小屋——陪她说话、喂点心、每日签到、给她换装、用星星买家具布置房间；点屋里的花架可以去她的花园",
    "慕斯的花园：室内花园——种子在种子商店买（雏菊、三色堇、郁金香常驻，山茶花是 10 月到 12 月的秋季限定、圣诞树是 11 月到次年 1 月的冬季限定），种下后每天浇水、花开后收获攒星星并收进图鉴",
    "慕斯的衣橱：慕斯的全部服装都在这一页——完成站里的小成就（向前冲高分、猜县答对、留言板留言、集齐有照片县的章、花园收获）解锁新衣服，在衣橱页换装",
    "小屋家具城：在小屋里的家具店——用星星买家具、逐件逐级升级（原木、胡桃、奶油法式、星空限定四档），新存档还能领一次性的新手装修基金",
    "收藏图鉴：家具和服装的合并图鉴——能看收集进度和每一件的解锁办法",
  ],
  jp: [
    "ホーム：自己紹介と各コーナーへの入口",
    "プロフィール：学歴と職務経歴",
    "ラボ：小さな実験とツール（詳細は「ラボのプロジェクト」）",
    "ゲストブック：訪問者がメッセージを残す場所",
    "ミニゲーム：上にダッシュ、写真で県当てクイズ、ムースのお部屋、ムースのガーデン",
    "上にダッシュ（Muse Dash）：ムースを操作して上へ走り、データを集めてウイルスを避けるゲーム",
    "写真で県当てクイズ：旅行写真を見て、撮った県を当てるクイズ",
    "ムースのお部屋：ムースが暮らす部屋——お話し、おやつ、毎日のチェックイン、着せ替え、スターで家具を買って模様替えができます。部屋のフラワースタンドから彼女のガーデンへ行けます",
    "ムースのガーデン：室内ガーデン——種は種屋さんで買います（デイジー、パンジー、チューリップは常設、サザンカは10月から12月の秋限定、クリスマスツリーは11月から翌年1月の冬限定）。植えて毎日水やりをし、花が咲いたら収穫してスターと図鑑に",
    "ムースのクローゼット：ムースの服が全部あるページ——サイト内の小さな実績（ダッシュの高スコア、県当てクイズ、ゲストブックへの投稿、写真のある県のスタンプ集め、ガーデンの収穫）で新しい服が解放され、このページで着替えます",
    "お部屋家具タウン：小屋の中の家具屋さん——スターで家具を買い、1つずつ順番にアップグレード（ナチュラル、ウォールナット、クリームフレンチ、星空限定の4段階）。新しいセーブデータでは模様替え基金も受け取れます",
    "コレクション図鑑：家具と服を合わせた図鑑——収集の進み具合と、それぞれの解放条件が見られます",
  ],
  en: [
    "Home: Zeli's intro and the entry points to every section",
    "Profile: education and career history",
    "Lab: small engineering experiments and tools (see Lab Projects for details)",
    "Guestbook: where visitors leave messages",
    "Games: the games hub — Muse Dash, the Prefecture Quiz, Mousse's Room, and Mousse's Garden",
    "Muse Dash: guide Mousse upward, collecting data and dodging viruses",
    "Prefecture Quiz: guess which prefecture each travel photo was taken in",
    "Mousse's Room: where Mousse lives — chat with her, feed her snacks, check in daily, change her outfits, and buy furniture with stars to decorate the room; the flower stand in the room leads to her garden",
    "Mousse's Garden: her indoor garden — seeds are sold at the seed shop (daisies, pansies and tulips year-round; sasanqua only in autumn, October to December, and a Christmas tree only in the winter window, November to January); plant them, water daily, and harvest blooms for stars and the collection album",
    "Mousse's Closet: the page with all of Mousse's outfits — unlock new ones through little achievements around the site (Dash high scores, the prefecture quiz, posting in the guestbook, stamping every photo prefecture, garden harvests) and change outfits on this page",
    "Furniture Town: the furniture shop inside her room — buy furniture with stars and upgrade it piece by piece through four tiers (Natural Wood, Walnut, Cream French, Starry Limited); new saves can also claim a one-time furnishing fund",
    "Collection: the combined furniture and outfit album — see your collection progress and how to unlock each piece",
  ],
};

// 本站技术栈（公开信息：仓库本身就是 public）。访客问技术实现时以此为准，
// 避免模型凭印象编造（如体检 G4.5 曾误答 GitHub Pages 静态站）。
const SITE_TECH: Record<LingLocale, string> = {
  cn: "本站技术：Next.js + React 构建，部署于 Vercel，源码公开在 GitHub（github.com/zlzhou1022-cloud/zeli-portfolio）",
  jp: "このサイトの技術：Next.js + React で構築し、Vercel にデプロイ。ソースコードは GitHub で公開（github.com/zlzhou1022-cloud/zeli-portfolio）",
  en: "This site: built with Next.js + React, deployed on Vercel; source code is public on GitHub (github.com/zlzhou1022-cloud/zeli-portfolio)",
};

// 摄影器材。此前这条事实只出现在 few-shot 示例的回答里，模型在游记语境下
// 检索不到、误答「没有提到相机型号」（体检 G7.4），故提升为作者区正式事实。
const CAMERA_GEAR: Record<LingLocale, string> = {
  cn: "摄影器材：旅行照片主要使用 Fujifilm X-S20 拍摄",
  jp: "撮影機材：旅行写真は主に Fujifilm X-S20 で撮影",
  en: "Camera gear: travel photos are mainly shot on a Fujifilm X-S20",
};

// 旅行覆盖事实（站长 2026-11-19 追加）：47 县全部去过，但有照片的只有一部分县。
// 有照片的县名单按 travel-data 动态生成，新增旅程自动扩容，不要写死。
const TRAVEL_COVERAGE: Record<LingLocale, (n: number, names: string) => string> = {
  cn: (n, names) =>
    `旅行覆盖：周泽立已走遍日本全部 47 个都道府县。但本站相册目前只收录了其中 ${n} 个县的照片：${names}。访客问「去过 X 县吗」——去过；问「有 X 县的照片或游记吗」——只有上述县有，其余县暂未收录，不要编造不存在的照片或游记。`,
  jp: (n, names) =>
    `旅行カバー範囲：Zeli は日本の47都道府県をすべて訪れています。ただし本サイトのアルバムに写真があるのは次の ${n} 県だけです：${names}。「X 県に行ったことがありますか」と聞かれたら、行ったことがあると答えてください。「X 県の写真や旅行記はありますか」と聞かれたら、上記の県のみで、それ以外は未収録です。存在しない写真や旅行記を捏造しないでください。`,
  en: (n, names) =>
    `Travel coverage: Zeli has visited all 47 prefectures of Japan. However, the albums on this site currently include photos from only these ${n} prefectures: ${names}. If a visitor asks "Has he been to prefecture X?" — yes, he has been to all 47. If they ask "Are there photos or a story from prefecture X?" — only the prefectures listed above have any; do not invent photos or stories that do not exist.`,
};

// 输出体积守卫（2026-12-04 由字符口径改为 token 口径）：超过此预算时逐图说明
// 降级（见 buildKnowledge）。旧守卫按字符计（6000 字符），英文知识区 L2 组装为
// 6141 字符 > 6000，英文访客被静默降级到 L3（零常驻图说），而中日文在约
// 2700–3100 字符就通过——字符口径对英文是系统性误伤。token 估算按
// CJK 字符约 1.1、其他字符约 0.27（以 o200k 实测校准，误差约 ±5%），
// 预算 3000 token 让三语当前 L2 均通过、并留约 5 辑游记的增长空间。
const MAX_KNOWLEDGE_TOKENS = 3000;

function estimateTokens(text: string): number {
  let cjk = 0;
  for (const ch of text) {
    if (/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(ch)) cjk++;
  }
  return Math.ceil(cjk * 1.1 + (text.length - cjk) * 0.27);
}

// 逐图说明降级等级：0=全量，1=每辑 4 张，2=每辑 2 张，3=不带说明（仅索引）。
// 分区预算（2026-11-19 与 ChatGPT 讨论后定）：作者/履历/页面/旅行覆盖等核心事实
// 与游记索引（标题/日期/张数）永不截断，只有逐图说明分级降级——旧实现只有
// 「全量→每辑4张」两档，游记一多就跳崖，现在改成四档平滑降级。
type CaptionLevel = 0 | 1 | 2 | 3;
const CAPTION_LIMITS: Record<CaptionLevel, number> = { 0: Infinity, 1: 4, 2: 2, 3: 0 };

function buildKnowledgeInner(locale: LingLocale, captionLevel: CaptionLevel): string {
  const m = MESSAGES[locale];
  const h = HEADINGS[locale];
  const p = m.ProfilePage;
  const lines: string[] = [];

  lines.push(`## ${h.author}`);
  // 姓名口径（站长 2026-12-05）：简体中文事实区称呼他用「周泽立」，不用英文名代指；jp/en 维持 Zeli Zhou。
  lines.push(locale === "cn" ? `- 周泽立（${p.role}）` : `- Zeli Zhou（${p.role}）`);
  lines.push(`- ${m.Home.bio}`);
  // 邮箱是 Profile 页公开信息，仅在事实区列出；提示词规定仅在访客明确询问联系方式时给出。
  lines.push(`- Email: zlzhou1022@gmail.com`);
  lines.push(`- ${SITE_TECH[locale]}`);
  lines.push(`- ${CAMERA_GEAR[locale]}`);

  lines.push(`## ${h.career}`);
  lines.push(`- ${p.mri.name}｜${p.mri.title}｜${p.mri.date}｜${p.mri.desc}`);
  lines.push(`- ${p.deloitte.name}｜${p.deloitte.title}｜${p.deloitte.date}｜${p.deloitte.desc}`);

  lines.push(`## ${h.education}`);
  lines.push(`- ${p.utokyo.name}｜${p.utokyo.degree}｜${p.utokyo.date}｜${h.thesis}: ${p.utokyo.thesis_title}`);
  lines.push(`- ${p.whu.name}｜${p.whu.degree}｜${p.whu.date}｜${h.thesis}: ${p.whu.thesis_title}`);

  lines.push(`## ${h.projects}`);
  for (const project of getAllProjects()) {
    const t = m.Projects[project.id as keyof typeof m.Projects] as
      | { title: string; description: string }
      | undefined;
    if (!t) continue;
    lines.push(`- ${t.title}（id: ${project.id}）｜${t.description}｜Tags: ${project.tags.join(", ")}｜URL: ${project.url}`);
  }

  lines.push(`## ${h.pages}`);
  for (const pageLine of PAGE_CONTENTS[locale]) {
    lines.push(`- ${pageLine}`);
  }

  lines.push(`## ${h.trips}`);
  const photoPrefIds = [...new Set(getAllTrips().flatMap((tr) => tr.photos.map((p) => p.prefecture)))];
  const photoPrefNames = photoPrefIds
    .map((id) => getPrefecture(id)?.[locale] ?? id)
    .join(locale === "en" ? ", " : "、");
  lines.push(`- ${TRAVEL_COVERAGE[locale](photoPrefIds.length, photoPrefNames)}`);
  for (const trip of getAllTrips()) {
    const t = m.Trips[trip.id as keyof typeof m.Trips] as
      | { title: string; photos: Record<string, string> }
      | undefined;
    if (!t) continue;
    const total = trip.photos.length;
    lines.push(`- ${t.title}（id: ${trip.id}）｜${trip.date}｜${total} ${h.photosUnit}`);
    const captions = trip.photos.map((_, i) => t.photos[String(i + 1)]).filter(Boolean);
    // 逐图说明不进常驻（第二批，2026-12-05）：captionLevel 恒为 3 时 shown 为空，
    // 下方循环自然不输出；保留分级机制是给守卫与审计留口径，照片细节一律走工具
    // （数据层 lib/ling/photo-data.ts）。索引行（标题/日期/张数）永不丢。
    const shown = captions.slice(0, CAPTION_LIMITS[captionLevel]);
    shown.forEach((caption, i) => {
      // 带上 travel-data 的短关键词（如「睡魔面部」「生剥鬼下山」），帮模型把照片与祭典/地点对准，避免混淆相近条目。
      const keyword = trip.photos[i]?.desc;
      lines.push(keyword ? `  ${i + 1}. 【${keyword}】${caption}` : `  ${i + 1}. ${caption}`);
    });
    // 不再输出「…等（N 张照片）」指针行：索引行已写明总张数，纯重复（2026-12-04 提示词压缩第一批）。
  }

  return lines.join("\n");
}

export function buildKnowledge(locale: LingLocale): string {
  // 提示词压缩第二批（2026-12-05，站长定案）：逐图说明**全部撤出常驻**。
  // 照片数据已结构化进 lib/ling/photo-data.ts（图说/标签/地点/关联全部由
  // travel-data + messages 派生），慕斯问到任何具体照片都走 get_trip_detail /
  // search_photos 现查——工具返回比常驻样本更全（116 张全量 vs 原每辑 2 张），
  // 常驻只保留游记索引行（标题/日期/张数）与旅行覆盖事实。
  // 此前（2026-11-19 起）常驻的是 L2 每辑 2 张样本，约 800–900 token/语种。
  const built = buildKnowledgeInner(locale, 3);
  if (estimateTokens(built) <= MAX_KNOWLEDGE_TOKENS) return built;
  // 连「仅索引」都超限 = 核心事实本身太长，必须人工精简（与 ChatGPT 讨论定的断言）。
  // 线上不抛错断聊（保可用性），但留一条醒目错误日志，审计脚本也会拦住。
  console.error(
    `[ling] knowledge for ${locale} is ~${estimateTokens(built)} tokens at index-only level (max ${MAX_KNOWLEDGE_TOKENS}). Core facts must be trimmed manually.`
  );
  return built;
}
