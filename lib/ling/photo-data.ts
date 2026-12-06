import { getAllTrips, getTripById } from "@/lib/travel-data";
import { getPrefecture } from "@/lib/prefectures";
import cnMessages from "@/messages/cn.json";
import jpMessages from "@/messages/jp.json";
import enMessages from "@/messages/en.json";
import type { LingLocale } from "./knowledge";

// 照片结构化数据层（2026-12-05 提示词压缩第二批）：
// 逐图说明不再常驻 system prompt，改由工具按需检索。本模块是照片数据的
// 唯一派生层——记录全部由 lib/travel-data.ts（结构字段）+ messages 三语图说
// 在运行时生成，不存在第二份人工维护的副本，新增/修改照片自动同步。
//
// 每条记录：所属相册、县/市/地点、三语同源的图说（按当前 locale 取）、
// 语义概念标签（程序化派生 + travel-data 手工 tags 合并）、同地点关联照片。
// 披露白名单与 knowledge.ts / tools.ts 相同：只读 travel-data 与 messages 的 Trips。

type MessagesShape = typeof cnMessages;

const MESSAGES: Record<LingLocale, MessagesShape> = {
  cn: cnMessages as MessagesShape,
  jp: jpMessages as unknown as MessagesShape,
  en: enMessages as unknown as MessagesShape,
};

export interface RelatedPhoto {
  photo: number; // 1-based index within the trip
  caption: string;
  path: string;
}

export interface PhotoRecord {
  tripId: string;
  tripTitle: string;
  photo: number; // 1-based
  caption: string;
  keyword: string; // travel-data 的短标签（照片「本体」是什么）
  prefectureId: string;
  prefecture: string; // 当前 locale 的县名
  prefectureVariants: string; // 三语县名拼接（供跨语言检索）
  place: string; // 当前 locale 的地点标签
  placeVariants: string; // 三语地点拼接（供跨语言检索）
  tags: string[]; // 概念 id（语言无关）：全部派生标签 ∪ 手工 tags（检索/过滤用）
  subjectTags: string[]; // 本体标签：只由 desc（本体短标签）与手工 tags 派生——图说里
  // 顺带提到的概念不算本体。工具返回给模型的是这一组（A/B 实测：把图说派生
  // 标签也当「照片标签」返回，会让模型把鲤鱼旗上的樱花图案当成樱花照片）。
  handTags: string[]; // travel-data 的手工本体标签（站长定，只用于本体判定）
  path: string; // /<locale>/travels/<tripId>?p=<n>
  related?: RelatedPhoto[]; // 同相册、同地点（place 相同）的其他照片，最多 3 张
}

// 概念词表：terms 用于（a）从 desc + 中文图说派生标签，（b）判断查询触发了
// 哪个概念。词条按本站 116 张照片的实际主题选，避免宽词误伤（如「面」会
// 命中「睡魔面部」，故食物只收「冷面/拉面」等长词）。
// descPrimary=false 的概念不许用 desc 判本体：温泉的「地狱」会误伤地狱蒸
// （本体是食物）——温泉本体只认 travel-data 的手工 tags（2026-11-19 老口径）。
export const PHOTO_CONCEPTS: { id: string; terms: string[]; descPrimary?: boolean }[] = [
  { id: "snow", terms: ["雪", "雾凇", "snow"] },
  { id: "sea", terms: ["海", "海岸", "海峡", "浅滩", "sea", "ocean", "coast"] },
  { id: "onsen", terms: ["温泉", "地狱", "足汤", "源泉", "onsen"], descPrimary: false },
  { id: "festival", terms: ["祭", "festival"] },
  { id: "shrine", terms: ["神社", "神宫", "鸟居", "shrine", "torii"] },
  { id: "temple", terms: ["寺", "天主堂", "temple"] },
  {
    id: "food",
    terms: ["冷面", "拉面", "荞麦面", "番茄面", "寿司", "丼", "佐贺牛", "黑猪", "冰淇淋", "地啤", "啤酒", "酒造", "团子", "柑橘汁", "烤鱿鱼", "food"],
  },
  { id: "night", terms: ["夜", "暮色", "夕阳", "night"] },
  { id: "bridge", terms: ["桥", "橋", "bridge"] },
  { id: "train", terms: ["电车", "列车", "铁道", "火车", "机关库", "train", "tram"] },
  { id: "mountain", terms: ["连峰", "岩木山", "立山", "樱岛", "mountain"] },
  { id: "castle", terms: ["天守", "castle"] },
  { id: "sakura", terms: ["樱花", "桜", "sakura"] },
  { id: "autumn-leaves", terms: ["红叶", "紅葉", "枫叶", "もみじ"] },
];

const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

// 标签派生（语言无关，只看 desc 与中文图说这两份文本）：
// - travel-data 的手工 tags 是站长定的本体标签，无条件合并；
// - 概念词命中 desc（照片本体短标签）→ 本体标签（subjectTags）；
// - 只命中中文图说的 → 检索标签（tags 有、subjectTags 无）：图说里顺带
//   出现的词条只配做检索线索，不配当照片的「本体标签」展示给模型。
function deriveTags(
  desc: string,
  captionCn: string,
  handTags?: string[],
): { tags: string[]; subjectTags: string[] } {
  const all = new Set<string>(handTags ?? []);
  const subject = new Set<string>(handTags ?? []);
  const hayDesc = norm(desc);
  const hayCap = norm(captionCn);
  for (const concept of PHOTO_CONCEPTS) {
    const terms = concept.terms.map(norm);
    if (terms.some((t) => hayDesc.includes(t))) {
      all.add(concept.id);
      subject.add(concept.id);
    } else if (terms.some((t) => hayCap.includes(t))) {
      all.add(concept.id);
    }
  }
  return { tags: [...all], subjectTags: [...subject] };
}

// 本体判定：这张照片「本体」是否就是某概念——手工 tags 命中，或概念词命中
// desc（短标签即本体定义）。图说里顺带出现的词、以及由此派生的标签都不算
// 本体（与 2026-11-19 温泉本体/顺带之分的既有口径一致，现推广到全部概念：
// 如黑猪丼图说里的温泉蛋派生了 onsen 标签，但本体是丼饭、不是温泉）。
export function isPrimaryFor(
  photo: { keyword: string; handTags: string[] },
  conceptId: string,
): boolean {
  if (photo.handTags.includes(conceptId)) return true;
  const concept = PHOTO_CONCEPTS.find((c) => c.id === conceptId);
  if (!concept || concept.descPrimary === false) return false;
  const hay = norm(photo.keyword);
  return concept.terms.map(norm).some((t) => hay.includes(t));
}

// 查询触发了哪些概念（任一概念词出现在查询里）。
export function triggeredConcepts(query: string): string[] {
  const q = norm(query);
  return PHOTO_CONCEPTS.filter((c) => c.terms.map(norm).some((t) => q.includes(t))).map((c) => c.id);
}

function tripTitle(locale: LingLocale, tripId: string): string {
  const t = MESSAGES[locale].Trips[tripId as keyof typeof MESSAGES.cn.Trips] as
    | { title: string }
    | undefined;
  return t?.title ?? tripId;
}

function captionOf(locale: LingLocale, tripId: string, index1: number): string {
  const t = MESSAGES[locale].Trips[tripId as keyof typeof MESSAGES.cn.Trips] as
    | { photos: Record<string, string> }
    | undefined;
  return t?.photos[String(index1)] ?? "";
}

export function getPhotoRecords(locale: LingLocale, tripId?: string): PhotoRecord[] {
  const trips = tripId ? [getTripById(tripId)].filter(Boolean) : getAllTrips();
  const records: PhotoRecord[] = [];
  for (const trip of trips) {
    if (!trip) continue;
    const title = tripTitle(locale, trip.id);
    // 同地点分组（place.cn 相同视为同一地点——与相册页的地点口径一致），
    // 组内其他照片即「关联照片」。
    const byPlace = new Map<string, number[]>();
    trip.photos.forEach((p, i) => {
      const arr = byPlace.get(p.place.cn) ?? [];
      arr.push(i + 1);
      byPlace.set(p.place.cn, arr);
    });
    trip.photos.forEach((photo, i) => {
      const n = i + 1;
      const pref = getPrefecture(photo.prefecture);
      const caption = captionOf(locale, trip.id, n);
      const captionCn = captionOf("cn", trip.id, n);
      const derived = deriveTags(photo.desc, captionCn, photo.tags);
      const related: RelatedPhoto[] = (byPlace.get(photo.place.cn) ?? [])
        .filter((m) => m !== n)
        .slice(0, 3)
        .map((m) => ({
          photo: m,
          caption: captionOf(locale, trip.id, m),
          path: `/${locale}/travels/${trip.id}?p=${m}`,
        }));
      records.push({
        tripId: trip.id,
        tripTitle: title,
        photo: n,
        caption,
        keyword: photo.desc,
        prefectureId: photo.prefecture,
        prefecture: pref ? pref[locale] : photo.prefecture,
        prefectureVariants: pref ? [pref.cn, pref.jp, pref.en].join(" ") : photo.prefecture,
        place: photo.place[locale] ?? photo.place.cn,
        placeVariants: [photo.place.cn, photo.place.jp, photo.place.en].join(" "),
        tags: derived.tags,
        subjectTags: derived.subjectTags,
        handTags: photo.tags ?? [],
        path: `/${locale}/travels/${trip.id}?p=${n}`,
        ...(related.length > 0 ? { related } : {}),
      });
    });
  }
  return records;
}

export function getTripPhotoRecords(locale: LingLocale, tripId: string): PhotoRecord[] {
  return getPhotoRecords(locale, tripId);
}
