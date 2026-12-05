-- 0024: مزامنة مرفقات الفواتير (الصور/PDF)
-- قبل هذا الإصلاح: المرفق يُحفظ محلياً فقط ولا يُرفع للخادم، وapply_purchase يتجاهل receipt_attachment_id
-- وapply_expense يقرأ الحقول من جذر الحمولة بدلاً من p->'expense' فتفشل كل مزامنات المصروفات،
-- وapply_purchase يقرأ items من داخل p->'purchase' بينما ترسلها الواجهة بجانبها فلا تُطبق أصناف الشراء على الخادم.
-- الآن: العميل يرفع الملف إلى Storage bucket "attachments" ويُدرج صف attachments قبل دفع العملية،
-- والدالتان تربطان receipt_attachment_id من الحمولة (يُهمَل إن لم يوجد صف المرفق بعد).

create or replace function apply_purchase(bid uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public as $$
declare
  uid uuid := auth.uid();
  purchase_payload jsonb := p->'purchase';
  debt_payload jsonb := nullif(p->'debt', 'null'::jsonb);
  items jsonb := p->'items';
  pid uuid := (purchase_payload->>'id')::uuid;
  total numeric(14,2) := (purchase_payload->>'totalAmountMinor')::bigint / 100.0;
  disc numeric(14,2) := (purchase_payload->>'discountMinor')::bigint / 100.0;
  net numeric(14,2) := (purchase_payload->>'netAmountMinor')::bigint / 100.0;
  paid numeric(14,2) := (purchase_payload->>'paidAmountMinor')::bigint / 100.0;
  rem numeric(14,2) := (purchase_payload->>'remainingAmountMinor')::bigint / 100.0;
  sup_id uuid := (purchase_payload->>'supplierId');
  acc_id uuid := (purchase_payload->>'accountId');
  method payment_method;
  occurred timestamptz := (purchase_payload->>'occurredAt')::timestamptz;
  acc record;
  purchase_no text;
  entry_id uuid;
  new_debt_id uuid := (debt_payload->>'id')::uuid;
  att_id uuid := nullif(purchase_payload->>'receiptAttachmentId','');
  item jsonb;
  item_qty numeric(14,3);
  item_price numeric(14,2);
  item_total numeric(14,2);
  items_sum numeric(14,2) := 0;
  result jsonb;
begin
  method := (purchase_payload->>'paymentMethod')::payment_method;
  if net <> total - disc or net <= 0 then
    raise exception 'VALIDATION: الصافي غير صحيح';
  end if;
  if paid < 0 or paid > net then raise exception 'VALIDATION: المدفوع خارج الحدود'; end if;
  if rem <> net - paid then raise exception 'VALIDATION: المتبقي غير صحيح'; end if;
  if method = 'credit' and paid <> 0 then
    raise exception 'VALIDATION: الشراء الآجل لا يقبل مبلغاً مدفوعاً';
  end if;
  if rem > 0 and sup_id is null then
    raise exception 'VALIDATION: الشراء الآجل يتطلب مورداً';
  end if;
  if rem > 0 and new_debt_id is null then
    raise exception 'VALIDATION: معرّف الدين مطلوب للجزء الآجل';
  end if;

  if items is not null and jsonb_typeof(items) = 'array' and jsonb_array_length(items) > 0 then
    for item in select * from jsonb_array_elements(items) loop
      if ((item->>'quantityMilli')::bigint) <= 0 then
        raise exception 'VALIDATION: كمية سطر غير صالحة';
      end if;
      item_qty := ((item->>'quantityMilli')::bigint) / 1000.0;
      item_price := ((item->>'unitPriceMinor')::bigint) / 100.0;
      item_total := ((item->>'totalMinor')::bigint) / 100.0;
      if item_total <> round(item_qty * item_price, 2) then
        raise exception 'VALIDATION: مجموع السطر لا يطابق الكمية × السعر';
      end if;
      if length(trim(coalesce(item->>'name',''))) = 0 then
        raise exception 'VALIDATION: اسم الصنف مطلوب';
      end if;
      items_sum := items_sum + item_total;
    end loop;
    if items_sum <> total then
      raise exception 'VALIDATION: مجموع الأصناف لا يطابق إجمالي الفاتورة';
    end if;
  else
    items := null;
  end if;

  if exists (select 1 from purchases where id = pid and business_id = bid) then
    raise exception 'DUPLICATE: فاتورة الشراء موجودة مسبقاً';
  end if;

  select * into acc from financial_accounts
    where id = acc_id and business_id = bid and deleted_at is null;
  if acc_id is not null and not found then
    raise exception 'VALIDATION: حساب الدفع غير موجود';
  end if;

  if att_id is not null and not exists (
    select 1 from attachments where id = att_id and business_id = bid
  ) then
    att_id := null;
  end if;

  purchase_no := next_doc_number(bid, 'purchase', occurred);

  insert into purchases (id, business_id, purchase_number, supplier_id, occurred_at, description,
    total_amount, discount, net_amount, payment_method, account_id, paid_amount,
    remaining_amount, transfer_reference, receipt_attachment_id, status, notes, created_by, posted_at)
  values (pid, bid, purchase_no, sup_id, occurred, coalesce(purchase_payload->>'description',''),
    total, disc, net, method, acc_id, paid, rem,
    nullif(purchase_payload->>'transferReference',''), att_id, 'posted', coalesce(purchase_payload->>'notes',''), uid, now());

  if items is not null then
    for item in select * from jsonb_array_elements(items) loop
      insert into purchase_items (id, business_id, purchase_id, product_id, name, quantity, unit_price, total)
      values ((item->>'id')::uuid, bid, pid, (item->>'productId')::uuid,
        item->>'name',
        ((item->>'quantityMilli')::bigint) / 1000.0,
        ((item->>'unitPriceMinor')::bigint) / 100.0,
        ((item->>'totalMinor')::bigint) / 100.0);

      if (item->>'productId')::uuid is not null then
        update products set quantity = quantity + ((item->>'quantityMilli')::bigint) / 1000.0
        where id = (item->>'productId')::uuid and business_id = bid and deleted_at is null;

        insert into inventory_movements (business_id, product_id, type, quantity, ref_type, ref_id, occurred_at, created_by)
        values (bid, (item->>'productId')::uuid, 'in',
          ((item->>'quantityMilli')::bigint) / 1000.0, 'purchase', pid, occurred, uid);
      end if;
    end loop;
  end if;

  insert into journal_entries (business_id, entry_number, occurred_at, description, source_type, source_id, status, created_by)
  values (bid, next_doc_number(bid, 'journal', occurred), occurred, 'فاتورة مشتريات — ' || coalesce(nullif(purchase_payload->>'description',''), 'بدون وصف'), 'purchase', pid, 'posted', uid)
  returning id into entry_id;

  insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit)
  values (bid, entry_id, '5900', net, 0);

  if paid > 0 and acc_id is not null then
    insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit, financial_account_id)
    values (bid, entry_id, gl_code_for_account(acc.type), 0, paid, acc_id);
    update financial_accounts
      set current_balance = current_balance - paid,
          total_withdrawals = total_withdrawals + paid
    where id = acc_id;
    perform assert_account_balance_ok(acc_id);
  end if;

  if rem > 0 then
    insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit, party_type, party_id)
    values (bid, entry_id, '2100', 0, rem, 'supplier', sup_id);

    insert into debts (id, business_id, direction, supplier_id, source_type, source_id,
      amount, paid_amount, remaining_amount, status)
    values (new_debt_id, bid, 'payable', sup_id, 'purchase', pid, rem, 0, rem, 'open');

    update purchases set debt_id = new_debt_id where id = pid;

    update suppliers set
      current_balance = current_balance + rem,
      total_transactions = total_transactions + net,
      last_transaction_at = occurred
    where id = sup_id;
  else
    update suppliers set
      total_transactions = total_transactions + net,
      last_transaction_at = occurred
    where id = sup_id;
  end if;

  perform op_audit(bid, 'create', 'purchase', pid, jsonb_build_object('purchase_number', purchase_no, 'net', net, 'paid', paid, 'remaining', rem,
    'items', coalesce(jsonb_array_length(items), 0), 'attachment', att_id is not null));

  result := jsonb_build_object(
    'doc', jsonb_build_object('id', pid, 'purchaseNumber', purchase_no, 'netAmountMinor', (net*100)::bigint,
      'paidAmountMinor', (paid*100)::bigint, 'remainingAmountMinor', (rem*100)::bigint, 'debtId', new_debt_id),
    'entryId', entry_id
  );
  return result;
end $$;

create or replace function apply_expense(bid uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public as $$
declare
  uid uuid := auth.uid();
  expense_payload jsonb := p->'expense';
  eid uuid := (expense_payload->>'id')::uuid;
  amount numeric(14,2) := (expense_payload->>'amountMinor')::bigint / 100.0;
  acc_id uuid := (expense_payload->>'accountId');
  occurred timestamptz := (expense_payload->>'occurredAt')::timestamptz;
  acc record;
  gl text := expense_payload->>'glCode';
  entry_id uuid;
  att_id uuid := nullif(expense_payload->>'receiptAttachmentId','');
  result jsonb;
begin
  if amount <= 0 then raise exception 'VALIDATION: مبلغ المصروف يجب أن يكون أكبر من صفر'; end if;
  if (expense_payload->>'paymentMethod')::text = 'credit' then
    raise exception 'VALIDATION: المصروف لا يقبل طريقة دفع آجل';
  end if;
  if not exists (
    select 1 from expense_categories
    where id = (expense_payload->>'categoryId')::uuid and business_id = bid
  ) then
    raise exception 'VALIDATION: تصنيف المصروف غير موجود';
  end if;

  select * into acc from financial_accounts
    where id = acc_id and business_id = bid and deleted_at is null;
  if not found then raise exception 'VALIDATION: حساب الدفع غير موجود'; end if;

  if exists (select 1 from expenses where id = eid and business_id = bid) then
    raise exception 'DUPLICATE: المصروف موجود مسبقاً';
  end if;

  if att_id is not null and not exists (
    select 1 from attachments where id = att_id and business_id = bid
  ) then
    att_id := null;
  end if;

  insert into expenses (id, business_id, title, category_id, amount, occurred_at,
    payment_method, account_id, receipt_attachment_id, status, notes, created_by, posted_at)
  values (eid, bid, expense_payload->>'title', (expense_payload->>'categoryId')::uuid, amount, occurred,
    (expense_payload->>'paymentMethod')::payment_method, acc_id, att_id,
    'posted', coalesce(expense_payload->>'notes',''), uid, now());

  insert into journal_entries (business_id, entry_number, occurred_at, description, source_type, source_id, status, created_by)
  values (bid, next_doc_number(bid, 'journal', occurred), occurred, 'مصروف — ' || expense_payload->>'title', 'expense', eid, 'posted', uid)
  returning id into entry_id;

  insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit)
  values (bid, entry_id, gl, amount, 0);
  insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit, financial_account_id)
  values (bid, entry_id, gl_code_for_account(acc.type), 0, amount, acc_id);

  update financial_accounts
    set current_balance = current_balance - amount,
        total_withdrawals = total_withdrawals + amount
  where id = acc_id;
  perform assert_account_balance_ok(acc_id);

  perform op_audit(bid, 'create', 'expense', eid, jsonb_build_object('title', expense_payload->>'title', 'amount', amount, 'attachment', att_id is not null));

  result := jsonb_build_object(
    'doc', jsonb_build_object('id', eid, 'amountMinor', (amount*100)::bigint),
    'entryId', entry_id
  );
  return result;
end $$;
