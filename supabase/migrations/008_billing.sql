-- カイタイ事務：月額・年額のお支払い（Stripe）
-- ・会社ごとに「無料（free）／支払い中（active）／解約（canceled）／未払い（none）」と「いつまで使えるか（paid_until）」を持つ
-- ・お支払いの状態は Stripe からの知らせ（stripe-webhook）だけが書きかえる。画面からは変えられない
-- ・kj_billing.enabled が false の間は、だれでも今までどおり使える（Stripe の準備ができてからオンにする）

alter table public.kj_companies add column if not exists billing_status text not null default 'none'
  check (billing_status in ('free', 'active', 'canceled', 'none'));
alter table public.kj_companies add column if not exists paid_until timestamptz;
alter table public.kj_companies add column if not exists billing_plan text;
alter table public.kj_companies add column if not exists stripe_customer_id text;
alter table public.kj_companies add column if not exists stripe_subscription_id text;
create index if not exists kj_companies_stripe_customer on public.kj_companies (stripe_customer_id);

-- 今ある会社（A・Y など、これまで使ってきた会社）はずっと無料
update public.kj_companies set billing_status = 'free' where billing_status = 'none' and created_at < now();

-- お支払いのしくみ全体のスイッチ（1行だけ）
create table if not exists public.kj_billing (
  id boolean primary key default true check (id),
  enabled boolean not null default false
);
insert into public.kj_billing (id, enabled) values (true, false) on conflict (id) do nothing;
alter table public.kj_billing enable row level security;
revoke all on public.kj_billing from anon, authenticated;

-- この会社を今使えるか（RLS の中で使う）
create or replace function public.kj_company_active(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not coalesce((select enabled from public.kj_billing where id), false)
      or exists (select 1 from public.kj_companies c where c.id = cid
                 and (c.billing_status = 'free' or (c.paid_until is not null and c.paid_until > now())));
$$;
revoke execute on function public.kj_company_active(uuid) from public, anon;
grant execute on function public.kj_company_active(uuid) to authenticated;

-- 画面に出す「お支払いの状態」（所属している人だけ）
create or replace function public.kj_billing_info(p_company uuid) returns json
language sql stable security definer set search_path = '' as $$
  select case when not public.kj_is_member(p_company) then null else json_build_object(
    'enabled', coalesce((select enabled from public.kj_billing where id), false),
    'active', public.kj_company_active(p_company),
    'status', c.billing_status, 'paid_until', c.paid_until, 'plan', c.billing_plan) end
  from public.kj_companies c where c.id = p_company;
$$;
revoke execute on function public.kj_billing_info(uuid) from public, anon;
grant execute on function public.kj_billing_info(uuid) to authenticated;

-- 案件・設定：使える会社だけ読み書きできる
drop policy if exists "company docs" on public.kj_docs;
create policy "company docs" on public.kj_docs
  for all to authenticated
  using (public.kj_is_member(company_id) and public.kj_company_active(company_id))
  with check (public.kj_is_member(company_id) and public.kj_company_active(company_id));

-- 代表が変えられるのは会社名だけ（お支払いの欄は変えられない）
revoke update on public.kj_companies from authenticated;
grant update (name) on public.kj_companies to authenticated;
