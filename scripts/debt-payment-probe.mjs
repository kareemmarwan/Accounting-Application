import { readFileSync } from "node:fs";

const env = readFileSync(".env.local", "utf8");
const SB_URL = /NEXT_PUBLIC_SUPABASE_URL=(.+)/.exec(env)?.[1]?.trim();
const ANON = /NEXT_PUBLIC_SUPABASE_ANON_KEY=(.+)/.exec(env)?.[1]?.trim();
const SERVICE = /SUPABASE_SERVICE_ROLE_KEY=(.+)/.exec(env)?.[1]?.trim();
const H = (token) => ({ apikey: token, Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
const SH = H(SERVICE);
const UH = { apikey: ANON, "Content-Type": "application/json" };
const nowIso = () => new Date().toISOString();

async function main() {
  const email = `dp-${Date.now()}@example.com`;
  const created = await fetch(`${SB_URL}/auth/v1/admin/users`, { method: "POST", headers: SH, body: JSON.stringify({ email, password: "Probe-Test-1234!", email_confirm: true }) }).then((r) => r.json());
  const userId = created?.user?.id ?? created?.id;
  const bid = crypto.randomUUID();
  await fetch(`${SB_URL}/rest/v1/businesses`, { method: "POST", headers: SH, body: JSON.stringify({ id: bid, name: "dp " + Date.now(), business_type: "grocery", owner_id: userId, currency: "ILS", plan: "free", subscription_status: "trialing", version: 1 }) });
  await fetch(`${SB_URL}/rest/v1/business_members`, { method: "POST", headers: SH, body: JSON.stringify({ business_id: bid, user_id: userId, role: "owner", status: "active" }) });
  const grant = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, { method: "POST", headers: H(ANON), body: JSON.stringify({ email, password: "Probe-Test-1234!" }) }).then((r) => r.json());
  UH.Authorization = `Bearer ${grant.access_token}`;

  const accId = crypto.randomUUID();
  const custId = crypto.randomUUID();
  const debtId = crypto.randomUUID();
  const a = await fetch(`${SB_URL}/rest/v1/financial_accounts`, { method: "POST", headers: SH, body: JSON.stringify({ id: accId, business_id: bid, name: "الصندوق", type: "cash", provider: "cash", opening_balance: 1000, current_balance: 1000, total_deposits: 1000, total_withdrawals: 0 }) });
  const c = await fetch(`${SB_URL}/rest/v1/customers`, { method: "POST", headers: SH, body: JSON.stringify({ id: custId, business_id: bid, name: "عميل" }) });
  const d = await fetch(`${SB_URL}/rest/v1/debts`, { method: "POST", headers: SH, body: JSON.stringify({ id: debtId, business_id: bid, direction: "receivable", customer_id: custId, source_type: "manual", amount: 10, paid_amount: 0, remaining_amount: 10, status: "open" }) });
  console.log("seeds:", a.status, c.status, d.status);

  const payId = crypto.randomUUID();
  const r = await fetch(`${SB_URL}/rest/v1/rpc/apply_debt_payment`, { method: "POST", headers: UH, body: JSON.stringify({ bid, p: { id: payId, debtId, accountId: accId, amountMinor: 500, paymentMethod: "cash", occurredAt: nowIso(), notes: "probe" } }) });
  console.log("RPC HTTP", r.status);
  console.log("BODY", (await r.text()).slice(0, 1000));

  await fetch(`${SB_URL}/rest/v1/businesses?id=eq.${bid}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/auth/v1/admin/users/${userId}`, { method: "DELETE", headers: SH });
  console.log("cleanup done");
}
main();
