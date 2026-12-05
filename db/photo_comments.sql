-- 照片评论表（2026-12-05，功能：每张相册照片底下的评论区）
-- 在 Supabase 控制台 SQL editor 里整段执行一次即可。
--
-- 设计口径：
-- - photo_key 存照片的存储路径段（如 'hokuriku2025May/p08.jpg'，即
--   lib/travel-data.ts 里 getImageUrl 的入参），绝不按页码存——相册重排
--   只会改序号、不会改文件路径，评论永远跟着照片本体走。
-- - region 只存地区文字（国家 · 行政区 · 城市，与留言板同口径），
--   原始 IP 绝不入库。
-- - RLS 开启且不给 anon 任何策略：读写全部走服务端（前台页面的
--   Server Component / Server Action 用 service role，后台同），
--   与 guestbook 的「anon key 不下发浏览器」口径一致且更严。

create table if not exists public.photo_comments (
  id uuid primary key default gen_random_uuid(),
  trip_id text not null,
  photo_key text not null,
  name text not null,
  message text not null,
  region text,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists photo_comments_photo_idx
  on public.photo_comments (trip_id, photo_key, created_at desc);

create index if not exists photo_comments_created_idx
  on public.photo_comments (created_at desc);

alter table public.photo_comments enable row level security;

-- 不建任何 policy：anon / authenticated 角色无权直读直写，
-- service role 天然绕过 RLS，服务端读写不受影响。
