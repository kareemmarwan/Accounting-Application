import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/core/supabase/server";
import { getSessionUser } from "@/features/auth/server/session";
import {
  MAX_ATTACHMENT_BYTES,
  attachmentUploadMetaSchema,
  isAllowedAttachmentMime
} from "@/core/validation/attachment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isSessionError(message: string): boolean {
  return /jwt|expired|invalid claim|unauthorized|401/i.test(message);
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "انتهت الجلسة — سجّل الدخول" }, { status: 401 });
  }

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ ok: false, error: "لم يتم إعداد Supabase" }, { status: 503 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "طلب غير صالح" }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ ok: false, error: "الملف مفقود" }, { status: 400 });
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return NextResponse.json(
      { ok: false, error: "حجم الملف أكبر من الحد المسموح (10 ميغابايت)" },
      { status: 413 }
    );
  }

  const metaCheck = attachmentUploadMetaSchema.safeParse({
    businessId: form.get("businessId"),
    attachmentId: form.get("attachmentId"),
    entityId: form.get("entityId"),
    entityType: form.get("entityType"),
    storagePath: form.get("storagePath"),
    mimeType: form.get("mimeType")
  });
  if (!metaCheck.success) {
    return NextResponse.json(
      { ok: false, error: metaCheck.error.issues[0]?.message ?? "بيانات المرفق غير صالحة" },
      { status: 400 }
    );
  }
  const meta = metaCheck.data;
  if (!isAllowedAttachmentMime(file.type) && file.type !== "") {
    return NextResponse.json({ ok: false, error: "نوع الملف غير مدعوم" }, { status: 415 });
  }

  const { error: uploadError } = await supabase.storage
    .from("attachments")
    .upload(meta.storagePath, file, {
      contentType: file.type || meta.mimeType,
      upsert: false
    });
  if (uploadError && !/exists|duplicate/i.test(uploadError.message)) {
    if (isSessionError(uploadError.message)) {
      return NextResponse.json({ ok: false, error: "انتهت الجلسة — سجّل الدخول" }, { status: 401 });
    }
    return NextResponse.json({ ok: false, error: uploadError.message }, { status: 502 });
  }

  const { error: insertError } = await supabase.from("attachments").insert({
    id: meta.attachmentId,
    business_id: meta.businessId,
    storage_path: meta.storagePath,
    bucket: "attachments",
    mime_type: meta.mimeType,
    size_bytes: file.size,
    entity_type: meta.entityType,
    entity_id: meta.entityId,
    uploaded_by: user.id
  });
  if (insertError) {
    const duplicate = insertError.code === "23505" || /duplicate/i.test(insertError.message);
    if (!duplicate) {
      if (isSessionError(insertError.message)) {
        return NextResponse.json({ ok: false, error: "انتهت الجلسة — سجّل الدخول" }, { status: 401 });
      }
      return NextResponse.json({ ok: false, error: insertError.message }, { status: 502 });
    }
  }

  return NextResponse.json({ ok: true });
}
