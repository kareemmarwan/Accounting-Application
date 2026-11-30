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
const H = (token) => ({ apikey: token, Authorization: `Bearer ${token}`, "Content-Type": "application/json" });

async function dexieSnapshot(page) {
  return page.evaluate(async () => {
    const dbName = "musaed-mali";
    const open = await new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName);
      req.onupgradeneeded = () => {};
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const readStore = (store) =>
      new Promise((resolve) => {
        try {
          const tx = open.transaction(store, "readonly");
          const req = tx.objectStore(store).getAll();
          req.onsuccess = () => resolve(req.result ?? []);
          req.onerror = () => resolve([]);
        } catch {
          resolve(null);
        }
      });
    const out = {};
    for (const store of ["businesses", "outbox", "products", "purchases"]) {
      out[store] = await readStore(store);
    }
    open.close();
    return out;
  });
}

async function main() {
  const email = `sync-e2e-${Date.now()}@example.com`;
  const password = "E2e-Test-1234!";

  const created = await fetch(`${SB_URL}/auth/v1/admin/users`, {
    method: "POST",
    headers: H(SERVICE),
    body: JSON.stringify({ email, password, email_confirm: true })
  }).then((r) => r.json());
  const userId = created?.user?.id ?? created?.id;
  report("مستخدم مؤقت", Boolean(userId), userId ?? "");

  const bid = crypto.randomUUID();
  let ins = await fetch(`${SB_URL}/rest/v1/businesses`, {
    method: "POST", headers: H(SERVICE),
    body: JSON.stringify({
      id: bid, name: "متجر فحص E2E", business_type: "grocery", owner_id: userId,
      currency: "ILS", plan: "basic", subscription_status: "active",
      trial_ends_at: new Date(Date.now() + 14 * 864e5).toISOString(), version: 1
    })
  });
  report("مشروع مؤقت", ins.ok, ins.ok ? bid : JSON.stringify(await ins.json()).slice(0, 150));
  ins = await fetch(`${SB_URL}/rest/v1/business_members`, {
    method: "POST", headers: H(SERVICE),
    body: JSON.stringify({ business_id: bid, user_id: userId, role: "owner", status: "active" })
  });
  report("عضوية", ins.ok, ins.ok ? "ok" : JSON.stringify(await ins.json()).slice(0, 150));

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--no-sandbox"] });
  const syncResponses = [];
  try {
    const page = await browser.newPage();
    page.on("response", (res) => {
      if (res.url().includes("/api/sync/")) {
        syncResponses.push({ url: res.request().url().split("/api")[1], status: res.status() });
      }
    });

    await page.goto(`${VERCEL}/login`, { waitUntil: "networkidle2", timeout: 60000 });
    await page.waitForSelector('input[type="email"]', { timeout: 30000 });
    await page.type('input[type="email"]', email, { delay: 10 });
    await page.type('input[type="password"]', password, { delay: 10 });
    await Promise.all([
      page.click('button[type="submit"]'),
      page.waitForNavigation({ waitUntil: "networkidle2", timeout: 60000 }).catch(() => {})
    ]);
    await sleep(4000);
    report("دخول حقيقي من الواجهة", page.url().includes("dashboard") || page.url().includes("onboarding"), page.url());

    await sleep(10000);
    let snap = await dexieSnapshot(page);
    report("سحب المشاريع إلى Dexie", (snap.businesses ?? []).length >= 1, `businesses=${(snap.businesses ?? []).length} businessId=${(snap.businesses ?? [])[0]?.id ?? "-"}`);

    await page.goto(`${VERCEL}/products`, { waitUntil: "networkidle2", timeout: 60000 });
    await sleep(3000);
    const clicked = await page.evaluate(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("منتج جديد"));
      if (btn) { btn.click(); return true; }
      return false;
    });
    report("فتح نموذج منتج", clicked, String(clicked));
    await sleep(1000);
    const clearType = async (sel, text) => {
      await page.click(sel, { clickCount: 3 });
      await page.keyboard.press("Backspace");
      await page.type(sel, text, { delay: 10 });
    };
    await clearType('input[name="name"]', "منتج فحص E2E");
    await clearType('input[name="purchasePrice"]', "8.00");
    await clearType('input[name="salePrice"]', "12.50");
    await clearType('input[name="quantity"]', "5");
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button[type="submit"]')].find((b) => b.textContent?.includes("إضافة المنتج"));
      btn?.click();
    });
    await sleep(2500);
    const formState = await page.evaluate(() => {
      const inputs = [...document.querySelectorAll("input")].map((i) => ({ name: i.name, value: i.value }));
      const errors = [...document.querySelectorAll("p")].map((p) => p.textContent).filter((t) => t && t.length < 120 && /مطلوب|غير صال|خطأ|أكمل/.test(t));
      const modalOpen = Boolean(document.querySelector('[role="dialog"], .modal, [data-open="true"]'));
      return { inputs, errors, modalOpen, bodySnippet: document.body.innerText.slice(0, 400) };
    });
    console.log("--- form state:", JSON.stringify(formState, null, 1).slice(0, 1200));
    await sleep(10000);

    snap = await dexieSnapshot(page);
    const products = snap.products ?? [];
    const outbox = snap.outbox ?? [];
    console.log("--- outbox rows:", JSON.stringify(outbox.map((o) => ({ opType: o.opType, status: o.status, attempts: o.attempts, lastError: o.lastError })), null, 1).slice(0, 900));
    console.log("--- products:", JSON.stringify(products.map((p) => ({ name: p.name, syncStatus: p.syncStatus, businessId: p.businessId }))));
    report("المنتج مخزون محلياً", products.length >= 1, String(products.length));
    report("الشبكة: نداءات sync", syncResponses.length > 0, JSON.stringify(syncResponses));

    await sleep(5000);
    const serverProducts = await fetch(`${SB_URL}/rest/v1/products?name=eq.منتج فحص E2E&select=id,name,business_id`, { headers: H(SERVICE) }).then((r) => r.json());
    report("المنتج وصل Supabase", Array.isArray(serverProducts) && serverProducts.length >= 1, JSON.stringify(serverProducts).slice(0, 200));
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
  console.log("FAIL | unexpected |", String(err?.stack ?? err));
}
const failed = results.filter((r) => !r.pass).length;
console.log(`=== ${results.length - failed}/${results.length} passed ===`);
process.exit(failed ? 1 : 0);
