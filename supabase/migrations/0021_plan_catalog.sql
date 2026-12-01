-- 0021: كتالوج خطط قابل للإدارة من لوحة الأدمن (ADR-24)
-- الخطط تصير بيانات (إضافة/تعديل/تعطيل) بدل ثوابت الكود + خصم/سعر مخصص لكل اشتراك

create table if not exists plans (
  id text primary key,
  label text not null,
  price_shekel numeric(8,2) not null default 0,
  max_members int not null default 1,
  trial_days int not null default 0,
  tagline text not null default '',
  is_active boolean not null default true,
  sort_order int not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version int not null default 1
);

insert into plans (id, label, price_shekel, max_members, trial_days, tagline, sort_order) values
  ('basic', 'أساسية', 29, 2, 0, 'مالك + موظف واحد', 1),
  ('pro', 'احترافية', 59, 4, 0, 'مالك + 3 موظفين بصلاحيات أدوار', 2),
  ('business', 'متعددة المشاريع', 99, 11, 0, 'مالك + 10 موظفين', 3)
on conflict (id) do nothing;

alter table plans enable row level security;

drop policy if exists plans_select on plans;
create policy plans_select on plans
  for select to authenticated
  using (true);

alter table subscriptions add column if not exists base_price numeric(8,2);
alter table subscriptions add column if not exists monthly_price numeric(8,2);
alter table subscriptions add column if not exists discount_percent int not null default 0;

alter table subscriptions drop constraint if exists subscriptions_plan_check;

create or replace function plan_max_members(plan_name text)
returns int
language sql
stable
as $$
  select coalesce(
    (select p.max_members from plans p where p.id = plan_name and p.is_active),
    1
  )
$$;
