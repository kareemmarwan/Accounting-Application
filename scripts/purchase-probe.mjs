import { readFileSync } from "node:fs";

const env = readFileSync(".env.local", "utf8");
const SB_URL = /NEXT_PUBLIC_SUPABASE_URL=(.+)/.exec(env)?.[1]?.trim();
const ANON = /NEXT_PUBLIC_SUPABASE_ANON_KEY=(.+)/.exec(env)?.[1]?.trim();
const SERVICE = /SUPABASE_SERVICE_ROLE_KEY=(.+)/.exec(env)?.[1]?.trim();
const VERCEL = "https://accounting-application-nu.vercel.app";

const results = [];
function report(name, pass, detail) {
  results.push({ pass });
  console.log(`${pass ? "PASS" : "FAIL"} | ${name} | ${detail}`);
}
const H = (token) => ({ apikey: token, Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
const SH = H(SERVICE);
const nowIso = () => new Date().toISOString();

async function pushOp(UH, bid, op) {
  const r = await fetch(`${VERCEL}/api/sync/push`, {
    method: "POST", headers: UH,
    body: JSON.stringify({ deviceId: "pur-probe-device-001", operations: [op] })
  });
  const text = await r.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 200) };
  }
  return { status: r.status, body };
}

async function main() {
  const email = `pur-probe-${Date.now()}@example.com`;
  const created = await fetch(`${SB_URL}/auth/v1/admin/users`, {
    method: "POST", headers: SH,
    body: JSON.stringify({ email, password: "Probe-Test-1234!", email_confirm: true })
  }).then((r) => r.json());
  const userId = created?.user?.id ?? created?.id;
  report("مستخدم مؤقت", Boolean(userId), userId ?? "");

  const bid = crypto.randomUUID();
  await fetch(`${SB_URL}/rest/v1/businesses`, {
    method: "POST", headers: SH,
    body: JSON.stringify({
      id: bid, name: "فحص مشتريات " + Date.now(), business_type: "grocery", owner_id: userId,
      currency: "ILS", plan: "free", subscription_status: "trialing", version: 1
    })
  });
  await fetch(`${SB_URL}/rest/v1/business_members`, {
    method: "POST", headers: SH,
    body: JSON.stringify({ business_id: bid, user_id: userId, role: "owner", status: "active" })
  });

  const grant = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: H(ANON),
    body: JSON.stringify({ email, password: "Probe-Test-1234!" })
  }).then((r) => r.json());
  const ref = SB_URL.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
  const session = {
    access_token: grant.access_token, token_type: grant.token_type,
    expires_in: grant.expires_in, expires_at: grant.expires_at,
    refresh_token: grant.refresh_token, user: grant.user
  };
  const cookieValue = `base64-${Buffer.from(JSON.stringify(session), "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
  const UH = { apikey: ANON, "Content-Type": "application/json", Cookie: `sb-${ref}-auth-token=${cookieValue}` };
  report("جلسة حقيقية", Boolean(grant.access_token), grant.access_token ? "ok" : "fail");

  const accId = crypto.randomUUID();
  await fetch(`${SB_URL}/rest/v1/financial_accounts`, {
    method: "POST", headers: SH,
    body: JSON.stringify({
      id: accId, business_id: bid, name: "الصندوق الرئيسي", type: "cash", currency: "ILS",
      opening_balance: 0, current_balance: 0, total_deposits: 0, total_withdrawals: 0,
      gl_account_code: "1100", is_active: true, version: 1
    })
  });
  const supId = crypto.randomUUID();
  await fetch(`${SB_URL}/rest/v1/suppliers`, {
    method: "POST", headers: SH,
    body: JSON.stringify({ id: supId, business_id: bid, name: "مورد الفحص", version: 1 })
  });
  report("بيئة: صندوق رصيده 0 + مورد", true, `${accId.slice(0, 8)} / ${supId.slice(0, 8)}`);

  const cid = crypto.randomUUID();
  await fetch(`${SB_URL}/rest/v1/customers`, {
    method: "POST", headers: SH,
    body: JSON.stringify({ id: cid, business_id: bid, name: "عميل الفحص", version: 1 })
  });

  const purchase = (id, paid, debtId, total = 1000) => ({
    businessId: bid,
    opType: "purchase.create",
    entityType: "purchases",
    entityId: id,
    payload: {
      clientOpId: id, createdAt: nowIso(),
      purchase: {
        id, occurredAt: nowIso(), supplierId: supId, description: "فحص",
        totalAmountMinor: total, discountMinor: 0, netAmountMinor: total,
        paymentMethod: paid > 0 ? "cash" : "credit", accountId: accId,
        paidAmountMinor: paid, remainingAmountMinor: total - paid,
        transferReference: null, receiptAttachmentId: null, debtId: debtId ?? null, notes: ""
      },
      items: [{ id: crypto.randomUUID(), productId: null, name: "صنف فحص", quantityMilli: 1000, unitPriceMinor: total, totalMinor: total }],
      debt: debtId ? { id: debtId, direction: "payable", partyId: supId, amountMinor: total - paid } : null
    }
  });

  const cashPurchaseId = crypto.randomUUID();
  let r = await pushOp(UH, bid, purchase(cashPurchaseId, 1000, null));
  const cashResult = r.body?.results?.[0];
  report(
    "شراء نقدي 10₪ وصندوق 0",
    Boolean(cashResult) && cashResult.ok === false,
    JSON.stringify(r.body).slice(0, 220)
  );

  const debtId = crypto.randomUUID();
  r = await pushOp(UH, bid, purchase(crypto.randomUUID(), 0, debtId));
  const creditResult = r.body?.results?.[0];
  report("شراء آجل 10₪ (بدون تلامس النقد)", creditResult?.ok === true, JSON.stringify(r.body).slice(0, 220));

  const saleId = crypto.randomUUID();
  r = await pushOp(UH, bid, {
    businessId: bid, opType: "sale.create", entityType: "sales", entityId: saleId,
    payload: {
      clientOpId: saleId, createdAt: nowIso(),
      sale: {
        id: saleId, occurredAt: nowIso(), customerId: null, description: "فحص بيع",
        totalAmountMinor: 1000, discountMinor: 0, netAmountMinor: 1000,
        paymentMethod: "cash", accountId: accId, paidAmountMinor: 1000,
        remainingAmountMinor: 0, debtId: null, notes: ""
      },
      items: [{ id: crypto.randomUUID(), productId: null, name: "صنف بيع", quantityMilli: 1000, unitPriceMinor: 1000, totalMinor: 1000 }],
      debt: null
    }
  });
  const saleResult = r.body?.results?.[0];
  report("بيع نقدي 10₪ (يدخل النقد)", saleResult?.ok === true, JSON.stringify(r.body).slice(0, 220));

  const cashPurchaseId2 = crypto.randomUUID();
  r = await pushOp(UH, bid, purchase(cashPurchaseId2, 500, null, 500));
  const cash2 = r.body?.results?.[0];
  report("شراء نقدي 5₪ بعد أن صار الصندوق 10₪", cash2?.ok === true, JSON.stringify(r.body).slice(0, 220));

  const paymentId = crypto.randomUUID();
  r = await pushOp(UH, bid, {
    businessId: bid, opType: "debt_payment.create", entityType: "debt_payments", entityId: paymentId,
    payload: {
      clientOpId: paymentId, createdAt: nowIso(),
      payment: {
        id: paymentId, debtId, direction: "payable", partyId: supId, occurredAt: nowIso(),
        amountMinor: 500, accountId: accId, paymentMethod: "cash", notes: ""
      },
      debtUpdate: { id: debtId, paidAmountMinor: 500, remainingAmountMinor: 500, status: "partial" }
    }
  });
  const payResult = r.body?.results?.[0];
  report("دفعة دين جزئية 5₪", payResult?.ok === true, JSON.stringify(r.body).slice(0, 220));

  const manualDebtId = crypto.randomUUID();
  r = await pushOp(UH, bid, {
    businessId: bid, opType: "manual_debt.create", entityType: "debts", entityId: manualDebtId,
    payload: {
      clientOpId: manualDebtId, createdAt: nowIso(),
      debt: { id: manualDebtId, direction: "receivable", partyId: cid, occurredAt: nowIso(), amountMinor: 700, notes: "" }
    }
  });
  const manualResult = r.body?.results?.[0];
  report("دين يدوي 7₪ لعميل", manualResult?.ok === true, JSON.stringify(r.body).slice(0, 220));

  const serverAccounts = await fetch(`${SB_URL}/rest/v1/financial_accounts?id=eq.${accId}&select=current_balance,total_deposits,total_withdrawals`, { headers: SH }).then((x) => x.json());
  const serverDebts = await fetch(`${SB_URL}/rest/v1/debts?business_id=eq.${bid}&select=amount,paid_amount,remaining_amount,status`, { headers: SH }).then((x) => x.json());
  console.log("--- الحساب بعد الفحص:", JSON.stringify(serverAccounts), "| الديون:", JSON.stringify(serverDebts));

  await fetch(`${SB_URL}/rest/v1/journal_entry_lines?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/journal_entries?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/debt_payments?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/debts?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/sale_items?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/purchase_items?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/sales?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/purchases?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/inventory_movements?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/operation_log?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/audit_logs?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/business_sequences?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/customers?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/suppliers?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/financial_accounts?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/business_members?business_id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/businesses?id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/auth/v1/admin/users/${userId}`, { method: "DELETE", headers: SH });
  console.log("cleanup done");
}

try {
  await main();
} catch (err) {
  console.log("FAIL | unexpected |", String(err?.message ?? err));
}
const failed = results.filter((r) => !r.pass).length;
console.log(`=== ${results.length - failed}/${results.length} passed ===`);
