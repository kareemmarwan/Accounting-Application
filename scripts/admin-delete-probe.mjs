import { readFileSync } from "node:fs";

const env = readFileSync(".env.local", "utf8");
const SB_URL = /NEXT_PUBLIC_SUPABASE_URL=(.+)/.exec(env)?.[1]?.trim();
const ANON = /NEXT_PUBLIC_SUPABASE_ANON_KEY=(.+)/.exec(env)?.[1]?.trim();
const SERVICE = /SUPABASE_SERVICE_ROLE_KEY=(.+)/.exec(env)?.[1]?.trim();

const results = [];
function report(name, pass, detail) {
  results.push({ pass });
  console.log(`${pass ? "PASS" : "FAIL"} | ${name} | ${detail}`);
}
const H = (token) => ({ apikey: token, Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
const SH = H(SERVICE);

async function main() {
  const stamp = Date.now();
  const email = `admin-probe-${stamp}@example.com`;
  const password = "Probe-Test-1234!";

  const created = await fetch(`${SB_URL}/auth/v1/admin/users`, {
    method: "POST", headers: SH,
    body: JSON.stringify({ email, password, email_confirm: true })
  }).then((r) => r.json());
  const userId = created?.user?.id ?? created?.id;
  report("مستخدم أدمن مؤقت", Boolean(userId), userId ?? "");

  const insAdmin = await fetch(`${SB_URL}/rest/v1/platform_admins`, {
    method: "POST", headers: SH,
    body: JSON.stringify({ user_id: userId, note: "مؤقت فحص" })
  });
  report("إضافة لمسؤولي المنصة", insAdmin.ok, insAdmin.ok ? "ok" : JSON.stringify(await insAdmin.json()).slice(0, 150));

  const grant = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: H(ANON),
    body: JSON.stringify({ email, password })
  }).then((r) => r.json());
  const UH = { apikey: ANON, Authorization: `Bearer ${grant.access_token}`, "Content-Type": "application/json" };
  report("جلسة حقيقية", Boolean(grant.access_token), grant.access_token ? "ok" : JSON.stringify(grant).slice(0, 120));

  const bid = crypto.randomUUID();
  const bname = "مشروع فحص الحذف " + stamp;
  let ins = await fetch(`${SB_URL}/rest/v1/businesses`, {
    method: "POST", headers: SH,
    body: JSON.stringify({
      id: bid, name: bname, business_type: "grocery", owner_id: userId,
      currency: "ILS", plan: "free", subscription_status: "trialing",
      trial_ends_at: new Date(Date.now() + 14 * 864e5).toISOString(), version: 1
    })
  });
  report("مشروع مؤقت", ins.ok, ins.ok ? bid : JSON.stringify(await ins.json()).slice(0, 150));
  ins = await fetch(`${SB_URL}/rest/v1/business_members`, {
    method: "POST", headers: SH,
    body: JSON.stringify({ business_id: bid, user_id: userId, role: "owner", status: "active" })
  });
  report("عضوية مالك", ins.ok, ins.ok ? "ok" : "");

  let rpc = await fetch(`${SB_URL}/rest/v1/rpc/admin_delete_business`, {
    method: "POST", headers: UH,
    body: JSON.stringify({ bid, confirm_name: "اسم خاطئ" })
  }).then(async (r) => ({ status: r.status, body: await r.json() }));
  report("رفض تأكيد خاطئ", rpc.status === 400 && /CONFIRM/.test(rpc.body.message ?? ""), JSON.stringify(rpc.body).slice(0, 120));

  let still = await fetch(`${SB_URL}/rest/v1/businesses?id=eq.${bid}&select=id`, { headers: SH }).then((r) => r.json());
  report("المشروع لم يُحذف قبل التأكيد الصحيح", Array.isArray(still) && still.length === 1, `rows=${still.length}`);

  rpc = await fetch(`${SB_URL}/rest/v1/rpc/admin_delete_business`, {
    method: "POST", headers: UH,
    body: JSON.stringify({ bid, confirm_name: bname })
  }).then(async (r) => ({ status: r.status, body: await r.json() }));
  report("حذف المشروع بتأكيد صحيح", rpc.status === 200 && rpc.body?.deleted === true, JSON.stringify(rpc.body).slice(0, 120));

  still = await fetch(`${SB_URL}/rest/v1/businesses?id=eq.${bid}&select=id`, { headers: SH }).then((r) => r.json());
  const members = await fetch(`${SB_URL}/rest/v1/business_members?business_id=eq.${bid}&select=id`, { headers: SH }).then((r) => r.json());
  report("المشروع وعضويته اختفيا فعلاً", still.length === 0 && members.length === 0, `businesses=${still.length} members=${members.length}`);

  const u2email = `admin-probe2-${stamp}@example.com`;
  const u2 = await fetch(`${SB_URL}/auth/v1/admin/users`, {
    method: "POST", headers: SH,
    body: JSON.stringify({ email: u2email, password: "Probe-Test-1234!", email_confirm: true })
  }).then((r) => r.json());
  const userId2 = u2?.user?.id ?? u2?.id;
  report("مستخدم ثانٍ مؤقت", Boolean(userId2), userId2 ?? "");

  const bid2 = crypto.randomUUID();
  await fetch(`${SB_URL}/rest/v1/businesses`, {
    method: "POST", headers: SH,
    body: JSON.stringify({
      id: bid2, name: "مشروع مالك المستخدم الثاني", business_type: "grocery", owner_id: userId2,
      currency: "ILS", plan: "free", subscription_status: "trialing", version: 1
    })
  });
  await fetch(`${SB_URL}/rest/v1/business_members`, {
    method: "POST", headers: SH,
    body: JSON.stringify({ business_id: bid2, user_id: userId2, role: "owner", status: "active" })
  });

  let rpc2 = await fetch(`${SB_URL}/rest/v1/rpc/admin_prepare_user_delete`, {
    method: "POST", headers: UH,
    body: JSON.stringify({ uid: userId2, confirm_email: u2email })
  }).then(async (r) => ({ status: r.status, body: await r.json() }));
  report("رفض حذف مالك مشاريع", rpc2.status === 400 && /HAS_BUSINESSES/.test(rpc2.body.message ?? ""), JSON.stringify(rpc2.body).slice(0, 140));

  await fetch(`${SB_URL}/rest/v1/business_members?business_id=eq.${bid2}`, { method: "DELETE", headers: SH });
  await fetch(`${SB_URL}/rest/v1/businesses?id=eq.${bid2}`, { method: "DELETE", headers: SH });

  rpc2 = await fetch(`${SB_URL}/rest/v1/rpc/admin_prepare_user_delete`, {
    method: "POST", headers: UH,
    body: JSON.stringify({ uid: userId2, confirm_email: "بريد-خاطئ@example.com" })
  }).then(async (r) => ({ status: r.status, body: await r.json() }));
  report("رفض بريد تأكيد خاطئ", rpc2.status === 400 && /CONFIRM/.test(rpc2.body.message ?? ""), JSON.stringify(rpc2.body).slice(0, 120));

  rpc2 = await fetch(`${SB_URL}/rest/v1/rpc/admin_prepare_user_delete`, {
    method: "POST", headers: UH,
    body: JSON.stringify({ uid: userId2, confirm_email: u2email })
  }).then(async (r) => ({ status: r.status, body: await r.json() }));
  report("تجهيز حذف الحساب ببريد صحيح", rpc2.status === 200 && rpc2.body?.prepared === true, JSON.stringify(rpc2.body).slice(0, 120));

  const del = await fetch(`${SB_URL}/auth/v1/admin/users/${userId2}`, { method: "DELETE", headers: SH });
  report("حذف حساب المستخدم الثاني", del.status === 200 || del.status === 204, `status=${del.status}`);

  const gone = await fetch(`${SB_URL}/auth/v1/admin/users/${userId2}`, { headers: SH });
  report("الحساب اختفى فعلاً", gone.status === 404, `status=${gone.status}`);

  await fetch(`${SB_URL}/rest/v1/platform_admins?user_id=eq.${userId}`, { method: "DELETE", headers: SH });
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
process.exit(failed ? 1 : 0);
