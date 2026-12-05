import { readFileSync } from "node:fs";
import puppeteer from "puppeteer-core";

const env = readFileSync(".env.local", "utf8");
const SB_URL = /NEXT_PUBLIC_SUPABASE_URL=(.+)/.exec(env)?.[1]?.trim();
const ANON = /NEXT_PUBLIC_SUPABASE_ANON_KEY=(.+)/.exec(env)?.[1]?.trim();
const SERVICE = /SUPABASE_SERVICE_ROLE_KEY=(.+)/.exec(env)?.[1]?.trim();
const VERCEL = "https://accounting-application-nu.vercel.app";
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

function base64url(str) {
  return Buffer.from(str, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const ref = SB_URL.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
const H = (token) => ({ apikey: token, Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
const results = [];
function report(name, pass, detail) {
  results.push({ pass });
  console.log(`${pass ? "PASS" : "FAIL"} | ${name} | ${detail}`);
}

async function main() {
  const email = `pull-probe-${Date.now()}@example.com`;
  const password = "Probe-Test-1234!";
  const created = await fetch(`${SB_URL}/auth/v1/admin/users`, {
    method: "POST", headers: H(SERVICE),
    body: JSON.stringify({ email, password, email_confirm: true })
  }).then((r) => r.json());
  const userId = created?.user?.id ?? created?.id;
  report("مستخدم مؤقت", Boolean(userId), userId ?? JSON.stringify(created).slice(0, 150));

  const grant = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: H(ANON),
    body: JSON.stringify({ email, password })
  }).then((r) => r.json());
  report("جلسة أولية", Boolean(grant?.access_token), grant?.user?.id ?? JSON.stringify(grant).slice(0, 150));

  const bid = crypto.randomUUID();
  let ins = await fetch(`${SB_URL}/rest/v1/businesses`, {
    method: "POST", headers: H(SERVICE),
    body: JSON.stringify({ id: bid, name: "فحص pull الكامل", business_type: "grocery", owner_id: userId, currency: "ILS", plan: "basic", subscription_status: "active", version: 1 })
  });
  report("مشروع مؤقت", ins.ok, ins.ok ? bid : JSON.stringify(await ins.json()).slice(0, 150));
  ins = await fetch(`${SB_URL}/rest/v1/business_members`, { method: "POST", headers: H(SERVICE), body: JSON.stringify({ business_id: bid, user_id: userId, role: "owner", status: "active" }) });
  report("عضوية المالك", ins.ok, ins.ok ? "ok" : JSON.stringify(await ins.json()).slice(0, 150));

  const products = [1, 2, 3].map((i) => ({ business_id: bid, name: `صنف ${i}`, sale_price: 10 + i, purchase_price: 5, is_active: true }));
  const prods = await fetch(`${SB_URL}/rest/v1/products`, { method: "POST", headers: H(SERVICE), body: JSON.stringify(products) });
  report("بيانات في الجداول", prods.ok, prods.ok ? "3 منتجات" : JSON.stringify(await prods.json()).slice(0, 150));

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    const cdp = await page.createCDPSession();
    await cdp.send("Network.enable");
    await page.goto(`${VERCEL}/login`, { waitUntil: "networkidle2", timeout: 60000 });

    const setSession = (session) =>
      cdp.send("Network.setCookie", {
        name: `sb-${ref}-auth-token`, value: `base64-${base64url(JSON.stringify(session))}`,
        domain: "accounting-application-nu.vercel.app", path: "/", expires: Math.floor(Date.now() / 1000) + 7200
      });

    await setSession({
      access_token: grant.access_token, token_type: grant.token_type,
      expires_in: grant.expires_in, expires_at: grant.expires_at,
      refresh_token: grant.refresh_token, user: grant.user
    });

    const fullPull = await page.evaluate(async (bid) => {
      const r = await fetch("/api/sync/pull", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: "pull-probe-001", businessId: bid, since: null })
      });
      const body = await r.json().catch(() => null);
      const tableCount = body?.deltas?.length ?? 0;
      return { status: r.status, ok: body?.ok, tableCount, error: body?.error };
    }, bid);
    report("PULL كامل (13 جدولاً) بجلسة سليمة", fullPull.ok === true, JSON.stringify(fullPull));

    const grant2 = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
      method: "POST", headers: H(ANON),
      body: JSON.stringify({ email, password })
    }).then((r) => r.json());
    const stale = {
      access_token: grant2.access_token, token_type: grant2.token_type,
      expires_in: 1, expires_at: Math.floor(Date.now() / 1000) - 7200,
      refresh_token: grant2.refresh_token, user: grant2.user
    };
    await setSession(stale);

    const stalePull = await page.evaluate(async (bid) => {
      const r = await fetch("/api/sync/pull", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: "pull-probe-001", businessId: bid, since: null })
      });
      const body = await r.json().catch(() => null);
      return { status: r.status, ok: body?.ok, error: body?.error, slice: JSON.stringify(body).slice(0, 200) };
    }, bid);
    report("PULL برمز وصول منتهي (يجب أن يُحدَّث تلقائياً)", stalePull.ok === true, JSON.stringify(stalePull));

    const race = await page.evaluate(async (bid) => {
      const results = await Promise.all(
        [1, 2, 3, 4].map(() =>
          fetch("/api/sync/pull", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ deviceId: "pull-probe-001", businessId: bid, since: null })
          }).then((r) => r.json().then((b) => ({ status: r.status, ok: b?.ok, error: b?.error })).catch(() => ({ status: r.status, parse: false })))
        )
      );
      return results;
    }, bid);
    const raceBad = race.filter((r) => r.status !== 200);
    report("سباق 4 طلبات PULL متوازية بجلسة منتهية", raceBad.length === 0, JSON.stringify(race));

    await setSession({ ...stale, refresh_token: "invalid-refresh-token-aaaaaaaa" });
    const deadPull = await page.evaluate(async (bid) => {
      const r = await fetch("/api/sync/pull", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: "pull-probe-001", businessId: bid, since: null })
      });
      const body = await r.json().catch(() => null);
      return { status: r.status, ok: body?.ok, error: body?.error };
    }, bid);
    report("جلسة ميتة كلياً تعيد 401 وليس 500", deadPull.status === 401, JSON.stringify(deadPull));
  } finally {
    await browser.close().catch(() => {});
  }

  await fetch(`${SB_URL}/rest/v1/products?business_id=eq.${bid}`, { method: "DELETE", headers: H(SERVICE) });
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
