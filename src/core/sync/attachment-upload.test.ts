import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDB } from "@/core/db/db";
import { makeSyncFields, newId } from "@/core/db/repositories";
import { uploadPendingAttachments } from "./attachment-upload";

const ENTITY_ID = "e0000000-0000-0000-0000-000000000009";

const originalEnv = {
  url: process.env.NEXT_PUBLIC_SUPABASE_URL,
  key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
};

async function clearDB() {
  const db = getDB();
  for (const table of db.tables) {
    await table.clear();
  }
}

async function seedAttachment(businessId: string, withBlob = true): Promise<string> {
  const db = getDB();
  const id = newId();
  const blob = new Blob(["attachment-bytes"], { type: "image/png" });
  if (withBlob) {
    await db.attachmentBlobs.put({ id, blob });
  }
  await db.attachmentsMeta.put({
    id,
    bucket: "attachments",
    storagePath: `${businessId}/purchases/${id}`,
    mimeType: "image/png",
    sizeBytes: blob.size,
    entityType: "purchases",
    entityId: ENTITY_ID,
    ...makeSyncFields({ businessId })
  });
  return id;
}

function okResponse(): Response {
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
}

describe("uploadPendingAttachments", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key-1234567890";
    return clearDB();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalEnv.url;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalEnv.key;
  });

  it("يرفع المرفق المعلق ويؤشره متزامناً", async () => {
    const businessId = newId();
    const id = await seedAttachment(businessId);
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) => okResponse()
    );
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await uploadPendingAttachments(businessId);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstCall = fetchMock.mock.calls[0];
    if (!firstCall) throw new Error("استدعاء ناقص");
    const init = firstCall[1];
    if (!init) throw new Error("استدعاء ناقص");
    expect(firstCall[0]).toBe("/api/attachments/upload");
    expect(init.method).toBe("POST");
    const form = init.body as FormData;
    expect(form.get("businessId")).toBe(businessId);
    expect(form.get("attachmentId")).toBe(id);
    expect(form.get("entityId")).toBe(ENTITY_ID);
    expect(form.get("entityType")).toBe("purchases");
    expect(form.get("mimeType")).toBe("image/png");
    const meta = await getDB().attachmentsMeta.get(id);
    expect(meta?.syncStatus).toBe("synced");
    expect(outcome.uploaded).toBe(1);
    expect(outcome.failed).toBe(0);
    expect(outcome.unauthorized).toBe(false);
  });

  it("ميتاداتا بلا Blob تُحذف محلياً", async () => {
    const businessId = newId();
    const id = await seedAttachment(businessId, false);
    const fetchMock = vi.fn(async () => okResponse());
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await uploadPendingAttachments(businessId);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await getDB().attachmentsMeta.get(id)).toBeUndefined();
    expect(outcome.uploaded).toBe(0);
  });

  it("انتهاء الجلسة يوقف الرفع ويبقي المرفق معلقاً", async () => {
    const businessId = newId();
    const id = await seedAttachment(businessId);
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: "انتهت الجلسة — سجّل الدخول" }), { status: 401 })
    );
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await uploadPendingAttachments(businessId);

    expect(outcome.unauthorized).toBe(true);
    expect(outcome.uploaded).toBe(0);
    const meta = await getDB().attachmentsMeta.get(id);
    expect(meta?.syncStatus).toBe("pending");
  });

  it("فشل الخادم يبقي المرفق معلقاً ويكمل بقية المرفقات", async () => {
    const businessId = newId();
    const failingId = await seedAttachment(businessId);
    const okId = await seedAttachment(businessId);
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const form = init?.body as FormData;
      if (form.get("attachmentId") === failingId) {
        return new Response(JSON.stringify({ error: "Storage غير متاح" }), { status: 502 });
      }
      return okResponse();
    });
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await uploadPendingAttachments(businessId);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(outcome.uploaded).toBe(1);
    expect(outcome.failed).toBe(1);
    expect(outcome.lastError).toBe("Storage غير متاح");
    const failing = await getDB().attachmentsMeta.get(failingId);
    const ok = await getDB().attachmentsMeta.get(okId);
    expect(failing?.syncStatus).toBe("pending");
    expect(ok?.syncStatus).toBe("synced");
  });

  it("خطأ الشبكة يوقف الرفع ويبقي المرفق معلقاً", async () => {
    const businessId = newId();
    const id = await seedAttachment(businessId);
    const fetchMock = vi.fn(async () => {
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await uploadPendingAttachments(businessId);

    expect(outcome.failed).toBe(1);
    expect(outcome.lastError).toBe("تعذر الاتصال — ستعاود المحاولة تلقائياً");
    const meta = await getDB().attachmentsMeta.get(id);
    expect(meta?.syncStatus).toBe("pending");
  });
});
