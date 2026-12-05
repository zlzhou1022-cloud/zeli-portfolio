#!/usr/bin/env node
// 慕斯事实区覆盖审计（2026-11-19 与 ChatGPT 讨论后定的轻量机制）。
// 目的：新增游记/页面后，先跑这支脚本再上线——它拦的是今晚三类事故的病根：
// 事实缺失（页面/游记没进事实区）、索引对不上（说明条数≠照片数）、导航缺路径。
// 用法：node scripts/audit-ling-facts.mjs ；有 FAIL 时退出码 1。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf-8");

let failures = 0;
const ok = (name, cond, detail = "") => {
  console.log(`[FACT AUDIT] ${name}: ${cond ? "OK" : "FAIL"}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
};

// 1) 游记数据 ↔ 三语说明 对齐
const travelSrc = read("lib/travel-data.ts");
const tripBlocks = travelSrc.split(/\n  \{\n    id: "/).slice(1);
const trips = tripBlocks.map((b) => {
  const id = b.split('"')[0];
  const end = b.indexOf("\n  },");
  const body = end >= 0 ? b.slice(0, end) : b;
  return { id, photoCount: (body.match(/src: getImageUrl\(/g) || []).length };
});
const msgs = {};
for (const lang of ["cn", "jp", "en"]) msgs[lang] = JSON.parse(read(`messages/${lang}.json`));
for (const trip of trips) {
  for (const lang of ["cn", "jp", "en"]) {
    const t = msgs[lang].Trips?.[trip.id];
    ok(`trip ${trip.id} in ${lang}`, Boolean(t?.title), t ? "" : "Trips 缺条目");
    if (t) {
      const n = Object.keys(t.photos || {}).length;
      ok(`trip ${trip.id} captions ${lang}`, n === trip.photoCount, `${n} 条说明 vs ${trip.photoCount} 张照片`);
    }
  }
}
for (const lang of ["cn", "jp", "en"]) {
  for (const key of Object.keys(msgs[lang].Trips || {})) {
    ok(`no orphan Trips.${key} (${lang})`, trips.some((t) => t.id === key));
  }
}

// 2) 事实区关键部件齐全
const knowledge = read("lib/ling/knowledge.ts");
ok("knowledge has TRAVEL_COVERAGE (47县事实)", knowledge.includes("TRAVEL_COVERAGE"));
ok("knowledge has PAGE_CONTENTS (页面事实)", knowledge.includes("PAGE_CONTENTS"));
for (const kw of ["小屋", "花园", "看图猜县", "向上冲", "留言板", "实验室", "个人主页"]) {
  ok(`page fact mentions ${kw}`, knowledge.includes(kw));
}

// 3) 导航覆盖全部可跳转路径
const tools = read("lib/ling/tools.ts");
const prompt = read("lib/ling/prompt.ts");
const staticPaths = tools.match(/const STATIC_PATHS = \[([^\]]+)\]/)?.[1] || "";
for (const p of staticPaths.match(/"([^"]*)"/g)?.map((s) => s.slice(1, -1)) || []) {
  if (p === "") continue;
  ok(`navigation lists ${p}`, prompt.includes(p));
}
ok("prompt has CLARIFY section", prompt.includes("CLARIFY"));
ok("tools guide mentions search_photos", prompt.includes("search_photos"));
ok("tools.ts has search_photos tool", tools.includes("search_photos: tool"));

// 4) 事实体积预警（粗估：三语逐图说明总字数，越接近上限越要留意分区预算）
let captionChars = 0;
for (const lang of ["cn", "jp", "en"]) {
  for (const t of Object.values(msgs[lang].Trips || {})) {
    captionChars += Object.values(t.photos || {}).join("").length;
  }
}
console.log(`[FACT AUDIT] caption chars (3 locales, all trips): ${captionChars}`);

// 5) 首页 prefNames 覆盖全部县 × 三语（2026-12-05 事故防回归：新县相册上线时 prefNames 漏补，
//    首页「正在看」直接显示裸键 Home.travel.prefNames.<id>）
const prefSrc = read("lib/prefectures.ts");
const prefIds = [...prefSrc.matchAll(/^\s+\["([a-z]+)",/gm)].map((m) => m[1]);
ok("prefectures master has 47 ids", prefIds.length === 47, `${prefIds.length} ids`);
for (const lang of ["cn", "jp", "en"]) {
  const pn = msgs[lang].Home?.travel?.prefNames || {};
  const missing = prefIds.filter((id) => !pn[id]);
  ok(`prefNames covers all prefectures (${lang})`, missing.length === 0, missing.length ? `缺: ${missing.join(", ")}` : "47/47");
}

// 6) 聊天层姓名口径（2026-12-05 站长定）：慕斯简体中文回答称呼站长必须用简体「周泽立」——
//    lib/ling 全域不得出现繁体「周澤立」，且 prompt 的 cn 身份段与 knowledge 的 cn 作者行须含「周泽立」。
//    注意范围仅限聊天层（lib/ling）；Profile 姓名牌是三语并列展示，含日文汉字形「周澤立」，由 6b 单独校验。
for (const f of ["knowledge.ts", "prompt.ts", "page-context.ts", "tools.ts", "quota.ts"]) {
  ok(`lib/ling/${f} has no 周澤立`, !read(`lib/ling/${f}`).includes("周澤立"));
}
ok("prompt cn identity names 周泽立", prompt.includes("周泽立的小代理"));
ok("knowledge cn facts name 周泽立", knowledge.includes("周泽立"));

// 6b) Profile 姓名牌（2026-12-05 站长定版）：三语名全展示——大字（nameMain）= 页面语种，
//     小字行（nameAlt）= 其余两语种、顺序写死；英文名只作「Zeli Zhou」（姓/名首字母大写），
//     本区禁止全大写装饰形「ZHOU ZELI」。
const NAME_PLATE = {
  cn: { main: "周泽立", alt: "周　澤立 · Zeli Zhou" },
  jp: { main: "周　澤立", alt: "Zeli Zhou · 周泽立" },
  en: { main: "Zeli Zhou", alt: "周　澤立 · 周泽立" },
};
for (const lang of ["cn", "jp", "en"]) {
  const p = msgs[lang].ProfilePage || {};
  ok(`profile nameMain (${lang})`, p.nameMain === NAME_PLATE[lang].main, `got: ${p.nameMain}`);
  ok(`profile nameAlt (${lang})`, p.nameAlt === NAME_PLATE[lang].alt, `got: ${p.nameAlt}`);
}
ok("profile page renders nameMain", read("app/[locale]/profile/page.tsx").includes('t("nameMain")'));

// 6c) 页脚与 en 元信息的日文形姓名（2026-12-05 与姓名牌统一）：凡展示给访客看的日文形
//     必须是「周　澤立」（周 + 全角空格 U+3000 + 澤立），不得出现无空格的「周澤立」。
//     范围：jp 页脚版权行、home-footer 非 cn 分支、en Metadata title/description。
//     不在范围：layout 的 keywords / JSON-LD alternateName（检索串，双形并存是刻意为之）。
const JP_NAME_SPACED = "周　澤立";
ok("jp footer copyright uses 周　澤立", (msgs.jp.Home?.footer?.copyright || "").includes(JP_NAME_SPACED));
ok("jp footer copyright has no unspaced 周澤立", !(msgs.jp.Home?.footer?.copyright || "").includes("周澤立"));
const footerSrc = read("components/home-footer.tsx");
ok("home-footer non-cn branch uses 周　澤立", footerSrc.includes(`Zeli Zhou（${JP_NAME_SPACED}）`));
ok("home-footer has no unspaced 周澤立", !footerSrc.includes("周澤立"));
ok("en metadata title uses 周　澤立", (msgs.en.Metadata?.title || "").includes(JP_NAME_SPACED));
ok("en metadata has no unspaced 周澤立", !(msgs.en.Metadata?.title || "").includes("周澤立") && !(msgs.en.Metadata?.description || "").includes("周澤立"));

console.log(failures === 0 ? "[FACT AUDIT] ALL OK" : `[FACT AUDIT] ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
