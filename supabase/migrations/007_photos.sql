-- 現場の写真（近隣・範囲・着工前・完了など）を置く場所。会社のメンバーだけが見られる
-- 置き場所の名前：<会社ID>/<現場ID>/<写真ID>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kj-photos', 'kj-photos', false, 15728640, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.kj_photo_company(p_name text) returns uuid
language sql immutable as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then split_part(p_name, '/', 1)::uuid end
$$;

drop policy if exists kj_photos_read on storage.objects;
create policy kj_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'kj-photos' and public.kj_is_member(public.kj_photo_company(name)));
drop policy if exists kj_photos_add on storage.objects;
create policy kj_photos_add on storage.objects for insert to authenticated
  with check (bucket_id = 'kj-photos' and public.kj_is_member(public.kj_photo_company(name)));
drop policy if exists kj_photos_del on storage.objects;
create policy kj_photos_del on storage.objects for delete to authenticated
  using (bucket_id = 'kj-photos' and public.kj_is_member(public.kj_photo_company(name)));

-- LINE から届いた写真を現場に足す（何枚も同時に届いても取りこぼさないよう、1回の更新で足す）
create or replace function public.kj_add_photo(p_company uuid, p_case text, p_photo jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update kj_docs set data = jsonb_set(data, '{photos}', coalesce(data->'photos', '[]'::jsonb) || jsonb_build_array(p_photo))
   where company_id = p_company and kind = 'case' and id = p_case and not deleted
   returning jsonb_array_length(data->'photos') into n;
  return coalesce(n, -1);
end $$;
revoke all on function public.kj_add_photo(uuid, text, jsonb) from public, anon, authenticated;

-- 現場を決める前に送られてきた写真（あとで現場名が届いたら、その現場に入れる）
create table if not exists public.kj_line_photo_wait (
  line_user_id text not null,
  message_id text not null,
  created_at timestamptz not null default now(),
  primary key (line_user_id, message_id)
);
alter table public.kj_line_photo_wait enable row level security; -- 画面からは使わない（Edge Function だけ）
