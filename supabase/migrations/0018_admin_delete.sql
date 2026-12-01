-- 0018: حذف المشروع أو الحساب من لوحة إدارة المنصة (ADR-22)
-- حذف ذرّي آمن بالترتيب الصحيح للقيود المرجعية (RESTRICT بين الأبناء) + تأكيد بالاسم/البريد

create or replace function admin_delete_business(bid uuid, confirm_name text)
returns jsonb
language plpgsql
security definer
set search_path = public as $$
declare
  bname text;
begin
  if auth.uid() is null or not exists (
    select 1 from platform_admins pa where pa.user_id = auth.uid()
  ) then
    raise exception 'FORBIDDEN: هذه العملية لمسؤول المنصة فقط';
  end if;

  select name into bname from businesses where id = bid;
  if bname is null then
    raise exception 'NOT_FOUND: المشروع غير موجود';
  end if;
  if confirm_name is null or confirm_name <> bname then
    raise exception 'CONFIRM: اكتب اسم المشروع بدقة للتأكيد';
  end if;

  update journal_entries set reversal_of_entry_id = null where business_id = bid;
  delete from sale_items where business_id = bid;
  delete from purchase_items where business_id = bid;
  delete from journal_entry_lines where business_id = bid;
  delete from journal_entries where business_id = bid;
  delete from debt_payments where business_id = bid;
  delete from debts where business_id = bid;
  delete from sales where business_id = bid;
  delete from purchases where business_id = bid;
  delete from expenses where business_id = bid;
  delete from inventory_movements where business_id = bid;
  delete from products where business_id = bid;
  delete from expense_categories where business_id = bid;
  delete from customers where business_id = bid;
  delete from suppliers where business_id = bid;
  delete from financial_accounts where business_id = bid;
  delete from chart_of_accounts where business_id = bid;
  delete from attachments where business_id = bid;
  delete from operation_log where business_id = bid;
  delete from audit_logs where business_id = bid;
  delete from notifications where business_id = bid;
  delete from subscriptions where business_id = bid;
  delete from sync_metadata where business_id = bid;
  delete from business_sequences where business_id = bid;
  delete from business_members where business_id = bid;
  delete from businesses where id = bid;

  return jsonb_build_object('deleted', true, 'name', bname);
end $$;

create or replace function admin_prepare_user_delete(uid uuid, confirm_email text)
returns jsonb
language plpgsql
security definer
set search_path = public as $$
declare
  uemail text;
  owned int;
begin
  if auth.uid() is null or not exists (
    select 1 from platform_admins pa where pa.user_id = auth.uid()
  ) then
    raise exception 'FORBIDDEN: هذه العملية لمسؤول المنصة فقط';
  end if;

  select email into uemail from auth.users where id = uid;
  if uemail is null then
    raise exception 'NOT_FOUND: المستخدم غير موجود';
  end if;
  if confirm_email is null or lower(btrim(confirm_email)) <> lower(uemail) then
    raise exception 'CONFIRM: اكتب بريد المستخدم بدقة للتأكيد';
  end if;

  select count(*) into owned from businesses where owner_id = uid and deleted_at is null;
  if owned > 0 then
    raise exception 'HAS_BUSINESSES: يملك % مشروعاً — احذف مشاريعه أولاً', owned;
  end if;

  update sales set created_by = (select owner_id from businesses where id = sales.business_id)
    where created_by = uid;
  update purchases set created_by = (select owner_id from businesses where id = purchases.business_id)
    where created_by = uid;
  update expenses set created_by = (select owner_id from businesses where id = expenses.business_id)
    where created_by = uid;
  update debt_payments set created_by = (select owner_id from businesses where id = debt_payments.business_id)
    where created_by = uid;
  update journal_entries set created_by = (select owner_id from businesses where id = journal_entries.business_id)
    where created_by = uid;
  update attachments set uploaded_by = (select owner_id from businesses where id = attachments.business_id)
    where uploaded_by = uid;
  update subscriptions set requested_by = (select owner_id from businesses where id = subscriptions.business_id)
    where requested_by = uid;
  update notifications set user_id = null where user_id = uid;
  delete from audit_logs where user_id = uid;
  delete from platform_admins where user_id = uid;

  return jsonb_build_object('prepared', true, 'email', uemail);
end $$;

grant execute on function admin_delete_business(uuid, text) to authenticated;
grant execute on function admin_prepare_user_delete(uuid, text) to authenticated;
