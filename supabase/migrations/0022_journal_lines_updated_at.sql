-- 0022: إصلاح 500 في /api/sync/pull — جدول journal_entry_lines ينقصه عمود updated_at
-- مسار السحب يفرز ويقارن كل الجداول المزامنة بـ updated_at، وقد أُدرج journal_entry_lines
-- ضمنها دون العمود، فأخفق كل سحب حقيقي بمعرّف مشروع: PGRST204 column journal_entry_lines.updated_at does not exist

alter table journal_entry_lines add column if not exists updated_at timestamptz;

update journal_entry_lines l
set updated_at = e.updated_at
from journal_entries e
where l.entry_id = e.id
  and l.updated_at is null;

update journal_entry_lines
set updated_at = now()
where updated_at is null;

alter table journal_entry_lines
  alter column updated_at set default now(),
  alter column updated_at set not null;

create index if not exists journal_entry_lines_business_updated_idx
  on journal_entry_lines (business_id, updated_at);
