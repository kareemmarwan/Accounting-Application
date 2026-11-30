import { readFileSync } from "node:fs";
import puppeteer from "puppeteer-core";

const env = readFileSync(".env.local", "utf8");
const SB_URL = /NEXT_PUBLIC_SUPABASE_URL=(.+)/.exec(env)?.[1]?.trim();
const ANON = /NEXT_PUBLIC_SUPABASE_ANON_KEY=(.+)/.exec(env)?.[1]?.trim();
const SERVICE = /SUPABASE_SERVICE_ROLE_KEY=(.+)/.exec(env)?.[1]?.trim();
const VERCEL = "https://accounting-application-nu.vercel.app";
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function report(name, pass, detail) {
  results.push({ pass });
  console.log(`${pass ? "PASS" : "FAIL"} | ${name} | ${detail}`);
}

function base64url(str) {
  return Buffer.from(str, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const ref = SB_URL.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];

const H = (token) => ({ apikey: token, Authorization: `Bearer ${token}`, "Content-Type": "application/json" });

async function main() {
  const email = `sync-probe-${Date.now()}@example.com`;
  const password = "Probe-Test-1234!";

  const created = await fetch(`${SB_URL}/auth/v1/admin/users`, {
    method: "POST",
    headers: H(SERVICE),
    body: JSON.stringify({ email, password, email_confirm: true })
  }).then((r) => r.json());
  const userId = created?.user?.id ?? created?.id;
  report("إنشاء مستخدم مؤقت", Boolean(userId), userId ?? JSON.stringify(created).slice(0, 200));

  const grant = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: H(ANON),
    body: JSON.stringify({ email, password })
  }).then((r) => r.json());
  const sessionOk = Boolean(grant?.access_token);
  report("دخول كلمة مرور", sessionOk, sessionOk ? `user=${grant.user.id}` : JSON.stringify(grant).slice(0, 200));

  const bid = crypto.randomUUID();
  const cols = (table, row) => fetch(`${SB_URL}/rest/v1/${table}`, { method: "POST", headers: H(SERVICE), body: JSON.stringify(row) });
  let ins = await cols("businesses", {
    id: bid, name: "مؤقت فحص المزامنة", business_type: "grocery", owner_id: userId,
    currency: "ILS", plan: "basic", subscription_status: "active",
    trial_ends_at: new Date(Date.now() + 14 * 864e5).toISOString(), version: 1
  });
  report("إنشاء مشروع مؤقت", ins.ok, ins.ok ? bid : JSON.stringify(await ins.json()).slice(0, 200));
  ins = await cols("business_members", { business_id: bid, user_id: userId, role: "owner", status: "active" });
  report("عضوية المالك", ins.ok, ins.ok ? "ok" : JSON.stringify(await ins.json()).slice(0, 200));

  const session = {
    access_token: grant.access_token, token_type: grant.token_type,
    expires_in: grant.expires_in, expires_at: grant.expires_at,
    refresh_token: grant.refresh_token, user: grant.user
  };
  const cookieValue = `base64-${base64url(JSON.stringify(session))}`;

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    const cdp = await page.createCDPSession();
    await cdp.send("Network.enable");
    await page.goto(`${VERCEL}/login`, { waitUntil: "networkidle2", timeout: 60000 });
    await cdp.send("Network.setCookie", {
      name: `sb-${ref}-auth-token`, value: cookieValue,
      domain: "accounting-application-nu.vercel.app", path: "/",
      expires: Math.floor(Date.now() / 1000) + 3600
    });

    const pull = await page.evaluate(async () => {
      const r = await fetch("/api/sync/pull", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: "sync-probe-device-001", since: null })
      });
      const body = await r.json().catch(() => null);
      return { status: r.status, ok: body?.ok, businesses: body?.deltas?.find((d) => d.table === "businesses")?.rows?.length ?? 0, error: body?.error };
    });
    report("PULL من فيرسل", pull.ok === true, JSON.stringify(pull));

    const cid = crypto.randomUUID();
    const push = await page.evaluate(async (bid, cid) => {
      const r = await fetch("/api/sync/push", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: "sync-probe-device-001",
          operations: [{
            businessId: bid, opType: "entity.upsert", entityType: "customers", entityId: cid,
            payload: { clientOpId: cid, createdAt: new Date().toISOString(), entityType: "customers", row: { id: cid, name: "عميل فحص المزامنة" } }
          }]
        })
      });
      const body = await r.json().catch(() => null);
      return { status: r.status, body };
    }, bid, cid);
    report("PUSH من فيرسل", push.body?.ok === true, JSON.stringify(push).slice(0, 300));

    const check = await fetch(`${SB_URL}/rest/v1/customers?id=eq.${cid}&select=id,name,business_id`, { headers: H(SERVICE) }).then((r) => r.json());
    report("العميل وصل قاعدة Supabase فعلياً", Array.isArray(check) && check.length === 1, JSON.stringify(check));
  } finally {
    await browser.close().catch(() => {});
  }

  await fetch(`${SB_URL}/rest/v1/customers?business_id=eq.${bid}`, { method: "DELETE", headers: H(SERVICE) });
  await fetch(`${SB_URL}/rest/v1/business_members?business_id=eq.${bid}`, { method: "DELETE", headers: H(SERVICE) });
  await fetch(`${SB_URL}/rest/v1/businesses?id=eq.${bid}`, { method: "DELETE", headers: H(SERVICE) });
  await fetch(`${SB_URL}/auth/v1/admin/users/${userId}`, { method: "DELETE", headers: H(SERVICE) });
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
