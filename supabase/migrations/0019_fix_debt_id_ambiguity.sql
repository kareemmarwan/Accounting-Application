-- 0019: إصلاح خطأ SQL «column reference "debt_id" is ambiguous» في apply_sale وapply_purchase
-- السبب: المتغير debt_id يتطابق مع عمود debt_id المضاف لجدولي sales/purchases فيظهر الغموض
-- عند «update ... set debt_id = debt_id» — الحل كما في 0013: إعادة تسمية المتغير إلى new_debt_id
-- كان الأثر: كل بيع/شراء آجل (بدين) يفشل على الخادم بينما تنجح المنتجات والجهات

create or replace function apply_sale(bid uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public as $$
declare
  uid uuid := auth.uid();
  sale_payload jsonb := p->'sale';
  debt_payload jsonb := nullif(p->'debt', 'null'::jsonb);
  items jsonb := sale_payload->'items';
  sid uuid := (sale_payload->>'id')::uuid;
  total numeric(14,2) := (sale_payload->>'totalAmountMinor')::bigint / 100.0;
  disc numeric(14,2) := (sale_payload->>'discountMinor')::bigint / 100.0;
  net numeric(14,2) := (sale_payload->>'netAmountMinor')::bigint / 100.0;
  paid numeric(14,2) := (sale_payload->>'paidAmountMinor')::bigint / 100.0;
  rem numeric(14,2) := (sale_payload->>'remainingAmountMinor')::bigint / 100.0;
  cust_id uuid := (sale_payload->>'customerId');
  acc_id uuid := (sale_payload->>'accountId');
  method payment_method;
  occurred timestamptz := (sale_payload->>'occurredAt')::timestamptz;
  acc record;
  sale_no text;
  entry_id uuid;
  result jsonb;
  new_debt_id uuid := (debt_payload->>'id')::uuid;
  item jsonb;
  item_qty numeric(14,3);
  item_price numeric(14,2);
  item_total numeric(14,2);
  items_sum numeric(14,2) := 0;
begin
  method := (sale_payload->>'paymentMethod')::payment_method;
  if net <> total - disc or net <= 0 then
    raise exception 'VALIDATION: الصافي غير صحيح';
  end if;
  if paid < 0 or paid > net then raise exception 'VALIDATION: المدفوع خارج الحدود'; end if;
  if rem <> net - paid then raise exception 'VALIDATION: المتبقي غير صحيح'; end if;
  if method = 'credit' and (acc_id is not null or paid <> 0) then
    raise exception 'VALIDATION: البيع الآجل لا يقبل حركة نقدية';
  end if;
  if rem > 0 and cust_id is null then
    raise exception 'VALIDATION: البيع الآجل يتطلب عميلاً';
  end if;
  if rem > 0 and new_debt_id is null then
    raise exception 'VALIDATION: معرّف الدين مطلوب للجزء الآجل';
  end if;

  if exists (select 1 from sales where id = sid and business_id = bid) then
    raise exception 'DUPLICATE: عملية البيع موجودة مسبقاً';
  end if;

  if jsonb_typeof(items) = 'array' then
    if jsonb_array_length(items) = 0 then
      raise exception 'VALIDATION: سطور الفاتورة فارغة';
    end if;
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
      raise exception 'VALIDATION: مجموع السطور لا يطابق إجمالي الفاتورة';
    end if;
  end if;

  select * into acc from financial_accounts
    where id = acc_id and business_id = bid and deleted_at is null;
  if acc_id is not null and not found then
    raise exception 'VALIDATION: حساب الاستلام غير موجود';
  end if;

  sale_no := next_doc_number(bid, 'sale', occurred);

  insert into sales (id, business_id, sale_number, customer_id, occurred_at, description,
    total_amount, discount, net_amount, payment_method, account_id, paid_amount,
    remaining_amount, status, notes, created_by, posted_at)
  values (sid, bid, sale_no, cust_id, occurred, coalesce(sale_payload->>'description',''),
    total, disc, net, method, acc_id, paid, rem, 'posted',
    coalesce(sale_payload->>'notes',''), uid, now());

  if jsonb_typeof(items) = 'array' then
    for item in select * from jsonb_array_elements(items) loop
      item_qty := ((item->>'quantityMilli')::bigint) / 1000.0;
      item_price := ((item->>'unitPriceMinor')::bigint) / 100.0;
      item_total := ((item->>'totalMinor')::bigint) / 100.0;

      insert into sale_items (id, business_id, sale_id, product_id, name, quantity, unit_price, total, line_note)
      values ((item->>'id')::uuid, bid, sid, (item->>'productId')::uuid,
        item->>'name', item_qty, item_price, item_total, nullif(item->>'lineNote',''));

      if (item->>'productId')::uuid is not null then
        update products set quantity = quantity - item_qty
        where id = (item->>'productId')::uuid and business_id = bid and deleted_at is null;

        insert into inventory_movements (business_id, product_id, type, quantity, ref_type, ref_id, occurred_at, created_by)
        values (bid, (item->>'productId')::uuid, 'out', item_qty, 'sale', sid, occurred, uid);
      end if;
    end loop;
  end if;

  insert into journal_entries (business_id, entry_number, occurred_at, description, source_type, source_id, status, created_by)
  values (bid, next_doc_number(bid, 'journal', occurred), occurred, 'عملية بيع — ' || coalesce(nullif(sale_payload->>'description',''), 'بدون وصف'), 'sale', sid, 'posted', uid)
  returning id into entry_id;

  insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit)
  values (bid, entry_id, '4100', 0, net);

  if paid > 0 and acc_id is not null then
    insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit, financial_account_id)
    values (bid, entry_id, gl_code_for_account(acc.type), paid, 0, acc_id);
    update financial_accounts
      set current_balance = current_balance + paid,
          total_deposits = total_deposits + paid
    where id = acc_id;
    perform assert_account_balance_ok(acc_id);
  end if;

  if rem > 0 then
    insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit, party_type, party_id)
    values (bid, entry_id, '1300', rem, 0, 'customer', cust_id);

    insert into debts (id, business_id, direction, customer_id, source_type, source_id,
      amount, paid_amount, remaining_amount, status)
    values (new_debt_id, bid, 'receivable', cust_id, 'sale', sid, rem, 0, rem, 'open');

    update sales set debt_id = new_debt_id where id = sid;

    update customers set
      current_balance = current_balance + rem,
      total_transactions = total_transactions + net,
      last_transaction_at = occurred
    where id = cust_id;
  else
    update customers set
      total_transactions = total_transactions + net,
      last_transaction_at = occurred
    where id = cust_id;
  end if;

  perform op_audit(bid, 'create', 'sale', sid, jsonb_build_object('sale_number', sale_no, 'net', net, 'paid', paid, 'remaining', rem, 'items', coalesce(jsonb_array_length(items), 0)));

  result := jsonb_build_object(
    'doc', jsonb_build_object('id', sid, 'saleNumber', sale_no, 'netAmountMinor', (net*100)::bigint,
      'paidAmountMinor', (paid*100)::bigint, 'remainingAmountMinor', (rem*100)::bigint, 'debtId', new_debt_id),
    'entryId', entry_id
  );
  return result;
end $$;

create or replace function apply_purchase(bid uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public as $$
declare
  uid uuid := auth.uid();
  purchase_payload jsonb := p->'purchase';
  debt_payload jsonb := nullif(p->'debt', 'null'::jsonb);
  items jsonb := purchase_payload->'items';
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

  purchase_no := next_doc_number(bid, 'purchase', occurred);

  insert into purchases (id, business_id, purchase_number, supplier_id, occurred_at, description,
    total_amount, discount, net_amount, payment_method, account_id, paid_amount,
    remaining_amount, transfer_reference, status, notes, created_by, posted_at)
  values (pid, bid, purchase_no, sup_id, occurred, coalesce(purchase_payload->>'description',''),
    total, disc, net, method, acc_id, paid, rem,
    nullif(purchase_payload->>'transferReference',''), 'posted', coalesce(purchase_payload->>'notes',''), uid, now());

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
    'items', coalesce(jsonb_array_length(items), 0)));

  result := jsonb_build_object(
    'doc', jsonb_build_object('id', pid, 'purchaseNumber', purchase_no, 'netAmountMinor', (net*100)::bigint,
      'paidAmountMinor', (paid*100)::bigint, 'remainingAmountMinor', (rem*100)::bigint, 'debtId', new_debt_id),
    'entryId', entry_id
  );
  return result;
end $$;
