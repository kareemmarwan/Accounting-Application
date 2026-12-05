import { getDB } from "@/core/db/db";
import { getSupabaseConfig } from "@/core/supabase/env";

export interface AttachmentUploadOutcome {
  uploaded: number;
  failed: number;
  unauthorized: boolean;
  lastError: string | null;
}

export async function uploadPendingAttachments(
  businessId: string
): Promise<AttachmentUploadOutcome> {
  const outcome: AttachmentUploadOutcome = {
    uploaded: 0,
    failed: 0,
    unauthorized: false,
    lastError: null
  };
  if (!getSupabaseConfig()) return outcome;

  const db = getDB();
  const pending = await db.attachmentsMeta
    .where("businessId")
    .equals(businessId)
    .filter((meta) => meta.syncStatus === "pending")
    .toArray();

  for (const meta of pending) {
    const record = await db.attachmentBlobs.get(meta.id);
    if (!record) {
      await db.attachmentsMeta.delete(meta.id);
      continue;
    }

    const form = new FormData();
    form.append("file", record.blob, meta.storagePath);
    form.append("businessId", meta.businessId);
    form.append("attachmentId", meta.id);
    form.append("entityId", meta.entityId);
    form.append("entityType", meta.entityType);
    form.append("storagePath", meta.storagePath);
    form.append("mimeType", meta.mimeType);

    let response: Response;
    try {
      response = await fetch("/api/attachments/upload", {
        method: "POST",
        body: form
      });
    } catch {
      outcome.failed += 1;
      outcome.lastError = "تعذر الاتصال — ستعاود المحاولة تلقائياً";
      break;
    }

    if (response.status === 401) {
      outcome.unauthorized = true;
      outcome.lastError = "انتهت الجلسة — سجّل الدخول";
      break;
    }

    if (!response.ok) {
      outcome.failed += 1;
      try {
        const body = (await response.json()) as { error?: string };
        outcome.lastError = body?.error ?? `فشل رفع المرفق (${response.status})`;
      } catch {
        outcome.lastError = `فشل رفع المرفق (${response.status})`;
      }
      continue;
    }

    await db.attachmentsMeta.update(meta.id, {
      syncStatus: "synced",
      updatedAt: new Date().toISOString(),
      version: meta.version + 1
    });
    outcome.uploaded += 1;
  }

  return outcome;
}
