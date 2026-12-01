-- 0020: إصلاح غموض SQL «column reference "amount" is ambiguous» في apply_debt_payment وapply_manual_debt
-- السبب: المتغير amount يتطابق مع عمود amount في جدولي debts/debt_payments
— أُعيدت التسمية pay_amount/debt_amount (نفس نمط إصلاح 0019)

create or replace function apply_debt_payment(bid uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public as $$
declare
  uid uuid := auth.uid();
  pay_id uuid := (p->>'id')::uuid;
  pay_amount numeric(14,2) := (p->>'amountMinor')::bigint / 100.0;
  debt_id uuid := (p->>'debtId')::uuid;
  direction debt_direction;
  debt record;
  acc_id uuid := (p->>'accountId')::uuid;
  acc record;
  occurred timestamptz := (p->>'occurredAt')::timestamptz;
  entry_id uuid;
  result jsonb;
begin
  if pay_amount <= 0 then raise exception 'VALIDATION: مبلغ الدفعة غير صحيح'; end if;

  select * into debt from debts where id = debt_id and business_id = bid and deleted_at is null;
  if not found then raise exception 'VALIDATION: الدين غير موجود'; end if;
  direction := debt.direction;
  if pay_amount > debt.remaining_amount then
    raise exception 'OVERPAYMENT: الدفعة تتجاوز المتبقي من الدين';
  end if;

  select * into acc from financial_accounts
    where id = acc_id and business_id = bid and deleted_at is null;
  if not found then raise exception 'VALIDATION: حساب الدفعة غير موجود'; end if;

  if exists (select 1 from debt_payments where id = pay_id and business_id = bid) then
    raise exception 'DUPLICATE: الدفعة موجودة مسبقاً';
  end if;

  insert into journal_entries (business_id, entry_number, occurred_at, description, source_type, source_id, status, created_by)
  values (bid, next_doc_number(bid, 'journal', occurred), occurred,
    case when direction = 'receivable' then 'دفعة من عميل' else 'سداد لمورد' end,
    'debt_payment', pay_id, 'posted', uid)
  returning id into entry_id;

  if direction = 'receivable' then
    insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit, financial_account_id)
    values (bid, entry_id, gl_code_for_account(acc.type), pay_amount, 0, acc_id);
    insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit, party_type, party_id)
    values (bid, entry_id, '1300', 0, pay_amount, 'customer', debt.customer_id);

    update financial_accounts
      set current_balance = current_balance + pay_amount,
          total_deposits = total_deposits + pay_amount
    where id = acc_id;
    perform assert_account_balance_ok(acc_id);

    update customers set current_balance = current_balance - pay_amount, last_transaction_at = occurred
      where id = debt.customer_id;
  else
    insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit, party_type, party_id)
    values (bid, entry_id, '2100', pay_amount, 0, 'supplier', debt.supplier_id);
    insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit, financial_account_id)
    values (bid, entry_id, gl_code_for_account(acc.type), 0, pay_amount, acc_id);

    update financial_accounts
      set current_balance = current_balance - pay_amount,
          total_withdrawals = total_withdrawals + pay_amount
    where id = acc_id;
    perform assert_account_balance_ok(acc_id);

    update suppliers set current_balance = current_balance - pay_amount, last_transaction_at = occurred
      where id = debt.supplier_id;
  end if;

  update debts set
    paid_amount = paid_amount + pay_amount,
    remaining_amount = remaining_amount - pay_amount,
    status = case when remaining_amount - pay_amount = 0 then 'settled' else 'partial' end
  where id = debt_id;

  insert into debt_payments (id, business_id, debt_id, amount, occurred_at, account_id,
    payment_method, journal_entry_id, notes, created_by)
  values (pay_id, bid, debt_id, pay_amount, occurred, acc_id,
    (p->>'paymentMethod')::payment_method, entry_id, coalesce(p->>'notes',''), uid);

  perform op_audit(bid, 'create', 'debt_payment', pay_id, jsonb_build_object('debtId', debt_id, 'amount', pay_amount));

  result := jsonb_build_object(
    'doc', jsonb_build_object('id', pay_id, 'amountMinor', (pay_amount*100)::bigint),
    'debt', jsonb_build_object('id', debt_id, 'paidAmountMinor', ((debt.paid_amount + pay_amount)*100)::bigint,
      'remainingAmountMinor', ((debt.remaining_amount - pay_amount)*100)::bigint),
    'entryId', entry_id
  );
  return result;
end $$;

create or replace function apply_manual_debt(bid uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public as $$
declare
  uid uuid := auth.uid();
  debt_payload jsonb := p->'debt';
  debt_id uuid := (debt_payload->>'id')::uuid;
  debt_amount numeric(14,2) := (debt_payload->>'amountMinor')::bigint / 100.0;
  direction debt_direction := (debt_payload->>'direction')::debt_direction;
  occurred timestamptz := (debt_payload->>'occurredAt')::timestamptz;
  entry_id uuid;
  result jsonb;
begin
  if debt_amount <= 0 then raise exception 'VALIDATION: مبلغ الدين غير صحيح'; end if;
  if exists (select 1 from debts where id = debt_id and business_id = bid) then
    raise exception 'DUPLICATE: الدين موجود مسبقاً';
  end if;

  if direction = 'receivable' then
    if not exists (select 1 from customers where id = (debt_payload->>'partyId')::uuid and business_id = bid) then
      raise exception 'VALIDATION: العميل غير موجود';
    end if;
    insert into debts (id, business_id, direction, customer_id, source_type, amount, paid_amount, remaining_amount, status, notes)
    values (debt_id, bid, 'receivable', (debt_payload->>'partyId')::uuid, 'manual', debt_amount, 0, debt_amount, 'open', coalesce(debt_payload->>'notes',''));

    insert into journal_entries (business_id, entry_number, occurred_at, description, source_type, source_id, status, created_by)
    values (bid, next_doc_number(bid, 'journal', occurred), occurred, 'دين يدوي — عميل', 'opening', debt_id, 'posted', uid)
    returning id into entry_id;
    insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit, party_type, party_id)
    values (bid, entry_id, '1300', debt_amount, 0, 'customer', (debt_payload->>'partyId')::uuid);
    insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit)
    values (bid, entry_id, '3100', 0, debt_amount);

    update customers set current_balance = current_balance + debt_amount, last_transaction_at = occurred
      where id = (debt_payload->>'partyId')::uuid;
  else
    if not exists (select 1 from suppliers where id = (debt_payload->>'partyId')::uuid and business_id = bid) then
      raise exception 'VALIDATION: المورد غير موجود';
    end if;
    insert into debts (id, business_id, direction, supplier_id, source_type, amount, paid_amount, remaining_amount, status, notes)
    values (debt_id, bid, 'payable', (debt_payload->>'partyId')::uuid, 'manual', debt_amount, 0, debt_amount, 'open', coalesce(debt_payload->>'notes',''));

    insert into journal_entries (business_id, entry_number, occurred_at, description, source_type, source_id, status, created_by)
    values (bid, next_doc_number(bid, 'journal', occurred), occurred, 'دين يدوي — مورد', 'opening', debt_id, 'posted', uid)
    returning id into entry_id;
    insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit)
    values (bid, entry_id, '3100', debt_amount, 0);
    insert into journal_entry_lines (business_id, entry_id, gl_account_code, debit, credit, party_type, party_id)
    values (bid, entry_id, '2100', 0, debt_amount, 'supplier', (debt_payload->>'partyId')::uuid);

    update suppliers set current_balance = current_balance + debt_amount, last_transaction_at = occurred
      where id = (debt_payload->>'partyId')::uuid;
  end if;

  perform op_audit(bid, 'create', 'manual_debt', debt_id, jsonb_build_object('amount', debt_amount, 'direction', direction));

  result := jsonb_build_object(
    'doc', jsonb_build_object('id', debt_id, 'amountMinor', (debt_amount*100)::bigint),
    'entryId', entry_id
  );
  return result;
end $$;
