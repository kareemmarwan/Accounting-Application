"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getSupabaseServerClient } from "@/core/supabase/server";
import { getSessionUser } from "@/features/auth/server/session";
import { NOT_CONFIGURED_MESSAGE } from "@/features/auth/services/auth-errors";
import {
  getAdminServiceClient
} from "@/features/admin/services/admin-service";
import { invalidateServerCache } from "@/core/cache/server-memory";

const planSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{1,23}$/, "معرّف خطة غير صالح");

const activateSchema = z.object({
  businessId: z.string().uuid("معرّف مشروع غير صالح"),
  plan: planSchema,
  months: z
    .number()
    .int("عدد الأشهر غير صالح")
    .min(1, "أقل مدة شهر واحد")
    .max(36, "الحد الأقصى 36 شهراً"),
  requestId: z.string().uuid("معرّف طلب غير صالح").nullable().optional(),
  notes: z.string().trim().max(200, "الملاحظة طويلة جداً").optional(),
  discountPercent: z
    .number()
    .int("نسبة الخصم غير صالحة")
    .min(0, "الخصم لا يجوز أن يكون سالباً")
    .max(100, "الحد الأقصى للخصم 100%")
    .optional(),
  monthlyPrice: z
    .number()
    .min(0, "السعر لا يجوز أن يكون سالباً")
    .max(100000, "السعر كبير جداً")
    .optional()
});

const rejectSchema = z.object({
  requestId: z.string().uuid("معرّف طلب غير صالح")
});

const extendSchema = z.object({
  businessId: z.string().uuid("معرّف مشروع غير صالح"),
  days: z
    .number()
    .int("عدد الأيام غير صالح")
    .min(1, "أقل مدة يوم واحد")
    .max(365, "الحد الأقصى 365 يوماً")
});

const cancelSchema = z.object({
  businessId: z.string().uuid("معرّف مشروع غير صالح")
});

const deleteBusinessSchema = z.object({
  businessId: z.string().uuid("معرّف مشروع غير صالح"),
  confirmName: z.string().trim().min(1, "اكتب اسم المشروع للتأكيد")
});

const deleteUserSchema = z.object({
  userId: z.string().uuid("معرّف مستخدم غير صالح"),
  confirmEmail: z.string().trim().min(3, "اكتب بريد المستخدم للتأكيد")
});

function mapDeleteError(message: string): string {
  if (/FORBIDDEN/i.test(message)) return "هذه العملية لمسؤول المنصة فقط";
  if (/NOT_FOUND/i.test(message)) return "غير موجود — حدّث الصفحة وأعد المحاولة";
  if (/CONFIRM/i.test(message)) return "التأكيد غير مطابق — اكتب الاسم بدقة";
  if (/HAS_BUSINESSES/i.test(message)) {
    const match = /يملك (\d+) مشروعا/.exec(message);
    return match
      ? `${match[0]} — احذف مشاريعه من القائمة أولاً`
      : "يملك مشاريع — احذف مشاريعه من القائمة أولاً";
  }
  if (/[\u0600-\u06FF]/.test(message)) {
    return message.replace(/^error:\s*/i, "").trim();
  }
  return `تعذر التنفيذ: ${message.slice(0, 160)}`;
}

export type AdminActionResult = { ok: boolean; error?: string };

interface AdminContext {
  admin: SupabaseClient;
  userId: string;
}

type AdminContextResult =
  | { ok: true; ctx: AdminContext }
  | { ok: false; error: string };

async function requireAdminContext(): Promise<AdminContextResult> {
  const user = await getSessionUser();
  if (!user) {
    return { ok: false, error: "انتهت الجلسة — سجّل الدخول من جديد" };
  }

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return { ok: false, error: NOT_CONFIGURED_MESSAGE };
  }

  const { data: adminRow } = await supabase
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!adminRow) {
    return { ok: false, error: "هذه العملية للمسؤول الأول للتطبيق فقط" };
  }

  const admin = getAdminServiceClient();
  if (!admin) {
    return {
      ok: false,
      error: "خدمة الإدارة غير مهيأة — أضف SUPABASE_SERVICE_ROLE_KEY إلى .env.local"
    };
  }

  return { ok: true, ctx: { admin, userId: user.id } };
}

function dbError(source: string, error: { code: string | null; message: string }): string {
  return `${source} (${error.code ?? "خطأ"}): ${error.message.slice(0, 160)}`;
}

export async function adminActivateSubscription(
  input: z.input<typeof activateSchema>
): Promise<AdminActionResult> {
  const parsed = activateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" };
  }

  const guard = await requireAdminContext();
  if (!guard.ok) return { ok: false, error: guard.error };
  const { admin, userId } = guard.ctx;
  const { businessId, plan, months, requestId, notes, discountPercent, monthlyPrice } = parsed.data;

  const planRowRes = await admin
    .from("plans")
    .select("id, label, price_shekel, is_active")
    .eq("id", plan)
    .maybeSingle();
  if (!planRowRes.error && !planRowRes.data) {
    return { ok: false, error: "الخطة غير موجودة في الكتالوج" };
  }
  const basePrice = Number(planRowRes.data?.price_shekel ?? 0);
  const discount = discountPercent ?? 0;
  const finalMonthlyPrice =
    monthlyPrice !== undefined
      ? Math.round(monthlyPrice * 100) / 100
      : Math.round(basePrice * (1 - discount / 100) * 100) / 100;

  const periodEnd = new Date();
  periodEnd.setMonth(periodEnd.getMonth() + months);
  const periodEndIso = periodEnd.toISOString();
  const nowIso = new Date().toISOString();

  if (requestId) {
    const { data: requestRow } = await admin
      .from("subscriptions")
      .select("id, business_id, status")
      .eq("id", requestId)
      .maybeSingle();
    if (!requestRow || requestRow.business_id !== businessId) {
      return { ok: false, error: "الطلب غير موجود" };
    }
    if (requestRow.status !== "requested") {
      return { ok: false, error: "هذا الطلب مُعالج سابقاً" };
    }

    const discountNote =
      discount > 0
        ? ` — خصم ${discount}% (${finalMonthlyPrice}₪ شهرياً)`
        : monthlyPrice !== undefined
          ? ` — سعر مخصص ${finalMonthlyPrice}₪ شهرياً`
          : "";
    const { error } = await admin
      .from("subscriptions")
      .update({
        plan,
        status: "active",
        activated_at: nowIso,
        period_end: periodEndIso,
        base_price: basePrice,
        monthly_price: finalMonthlyPrice,
        discount_percent: discount,
        notes: notes ? `مفعّل من الإدارة: ${notes}${discountNote}` : `مفعّل من الإدارة${discountNote}`
      })
      .eq("id", requestId);
    if (error) {
      return { ok: false, error: dbError("تعذر تفعيل الاشتراك", error) };
    }
  } else {
    const discountNote =
      discount > 0
        ? ` — خصم ${discount}% (${finalMonthlyPrice}₪ شهرياً)`
        : monthlyPrice !== undefined
          ? ` — سعر مخصص ${finalMonthlyPrice}₪ شهرياً`
          : "";
    const { error } = await admin.from("subscriptions").insert({
      business_id: businessId,
      plan,
      status: "active",
      requested_by: userId,
      activated_at: nowIso,
      period_end: periodEndIso,
      base_price: basePrice,
      monthly_price: finalMonthlyPrice,
      discount_percent: discount,
      notes: notes ? `تفعيل مباشر من الإدارة: ${notes}${discountNote}` : `تفعيل مباشر من الإدارة${discountNote}`
    });
    if (error) {
      return { ok: false, error: dbError("تعذر إنشاء الاشتراك", error) };
    }
  }

  const { error: businessError } = await admin
    .from("businesses")
    .update({ plan, subscription_status: "active" })
    .eq("id", businessId);
  if (businessError) {
    return { ok: false, error: dbError("تعذر تحديث حالة المشروع", businessError) };
  }

  revalidatePath("/admin");
  return { ok: true };
}

export async function adminRejectRequest(
  input: z.input<typeof rejectSchema>
): Promise<AdminActionResult> {
  const parsed = rejectSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" };
  }

  const guard = await requireAdminContext();
  if (!guard.ok) return { ok: false, error: guard.error };

  const { data: requestRow } = await guard.ctx.admin
    .from("subscriptions")
    .select("id, status")
    .eq("id", parsed.data.requestId)
    .maybeSingle();
  if (!requestRow) {
    return { ok: false, error: "الطلب غير موجود" };
  }
  if (requestRow.status !== "requested") {
    return { ok: false, error: "هذا الطلب مُعالج سابقاً" };
  }

  const { error } = await guard.ctx.admin
    .from("subscriptions")
    .update({
      status: "canceled",
      notes: "مرفوض من الإدارة"
    })
    .eq("id", parsed.data.requestId);
  if (error) {
    return { ok: false, error: dbError("تعذر رفض الطلب", error) };
  }

  revalidatePath("/admin");
  return { ok: true };
}

export async function adminExtendTrial(
  input: z.input<typeof extendSchema>
): Promise<AdminActionResult> {
  const parsed = extendSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" };
  }

  const guard = await requireAdminContext();
  if (!guard.ok) return { ok: false, error: guard.error };
  const { admin } = guard.ctx;

  const { data: businessRow, error: fetchError } = await admin
    .from("businesses")
    .select("subscription_status, trial_ends_at")
    .eq("id", parsed.data.businessId)
    .maybeSingle();
  if (fetchError || !businessRow) {
    return { ok: false, error: "المشروع غير موجود" };
  }
  if (businessRow.subscription_status === "active") {
    return {
      ok: false,
      error: "المشروع مشترك فعلياً — استخدم التفعيل أو الإيقاف بدلاً من تمديد التجربة"
    };
  }

  const current = businessRow.trial_ends_at
    ? Date.parse(businessRow.trial_ends_at)
    : Date.now();
  const base = Math.max(current, Date.now());
  const newEnd = new Date(base + parsed.data.days * 86_400_000).toISOString();

  const { error } = await admin
    .from("businesses")
    .update({ trial_ends_at: newEnd, subscription_status: "trialing" })
    .eq("id", parsed.data.businessId);
  if (error) {
    return { ok: false, error: dbError("تعذر تمديد التجربة", error) };
  }

  revalidatePath("/admin");
  return { ok: true };
}

export async function adminCancelSubscription(
  input: z.input<typeof cancelSchema>
): Promise<AdminActionResult> {
  const parsed = cancelSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" };
  }

  const guard = await requireAdminContext();
  if (!guard.ok) return { ok: false, error: guard.error };
  const { admin } = guard.ctx;

  const { error: businessError } = await admin
    .from("businesses")
    .update({ subscription_status: "canceled", plan: "free" })
    .eq("id", parsed.data.businessId);
  if (businessError) {
    return { ok: false, error: dbError("تعذر إيقاف الاشتراك", businessError) };
  }

  const { error: subsError } = await admin
    .from("subscriptions")
    .update({ status: "canceled" })
    .eq("business_id", parsed.data.businessId)
    .in("status", ["active", "requested"]);
  if (subsError) {
    return { ok: false, error: dbError("تعذر تحديث سجل الاشتراكات", subsError) };
  }

  revalidatePath("/admin");
  return { ok: true };
}

export async function adminDeleteBusiness(
  input: z.input<typeof deleteBusinessSchema>
): Promise<AdminActionResult> {
  const parsed = deleteBusinessSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" };
  }

  const guard = await requireAdminContext();
  if (!guard.ok) return { ok: false, error: guard.error };

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return { ok: false, error: NOT_CONFIGURED_MESSAGE };
  }

  const { error } = await supabase.rpc("admin_delete_business", {
    bid: parsed.data.businessId,
    confirm_name: parsed.data.confirmName
  });
  if (error) {
    return { ok: false, error: mapDeleteError(error.message) };
  }

  revalidatePath("/admin");
  return { ok: true };
}

export async function adminDeleteUser(
  input: z.input<typeof deleteUserSchema>
): Promise<AdminActionResult> {
  const parsed = deleteUserSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" };
  }

  const guard = await requireAdminContext();
  if (!guard.ok) return { ok: false, error: guard.error };
  const { admin } = guard.ctx;

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return { ok: false, error: NOT_CONFIGURED_MESSAGE };
  }

  const { error: prepareError } = await supabase.rpc("admin_prepare_user_delete", {
    uid: parsed.data.userId,
    confirm_email: parsed.data.confirmEmail
  });
  if (prepareError) {
    return { ok: false, error: mapDeleteError(prepareError.message) };
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(parsed.data.userId);
  if (deleteError) {
    return { ok: false, error: `تعذر حذف الحساب: ${deleteError.message.slice(0, 140)}` };
  }

  revalidatePath("/admin");
  return { ok: true };
}

const upsertPlanSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]{1,23}$/, "معرّف الخطة: حروف إنجليزية وأرقام (2-24)")
    .optional(),
  label: z.string().trim().min(2, "اسم الخطة مطلوب (حرفان على الأقل)").max(40, "الاسم طويل جداً"),
  priceShekel: z
    .number()
    .min(0, "السعر لا يجوز أن يكون سالباً")
    .max(100000, "السعر كبير جداً"),
  maxMembers: z
    .number()
    .int("عدد الأعضاء غير صالح")
    .min(1, "الحد الأدنى عضو واحد")
    .max(200, "الحد الأقصى 200 عضو"),
  trialDays: z
    .number()
    .int("أيام التجربة غير صالحة")
    .min(0, "أيام التجربة لا تكون سالبة")
    .max(365, "الحد الأقصى 365 يوماً"),
  tagline: z.string().trim().max(120, "الوصف طويل جداً").optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional()
});

export async function adminUpsertPlan(
  input: z.input<typeof upsertPlanSchema>
): Promise<AdminActionResult> {
  const parsed = upsertPlanSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" };
  }

  const guard = await requireAdminContext();
  if (!guard.ok) return { ok: false, error: guard.error };
  const { admin } = guard.ctx;

  const { id, label, priceShekel, maxMembers, trialDays, tagline, sortOrder, isActive } = parsed.data;
  const row = {
    label,
    price_shekel: Math.round(priceShekel * 100) / 100,
    max_members: maxMembers,
    trial_days: trialDays,
    tagline: tagline ?? "",
    sort_order: sortOrder ?? 100,
    is_active: isActive ?? true,
    updated_at: new Date().toISOString()
  };

  if (id) {
    const { data: existing } = await admin
      .from("plans")
      .select("id")
      .eq("id", id)
      .maybeSingle();
    if (!existing) {
      return { ok: false, error: "الخطة المراد تعديلها غير موجودة" };
    }
    const { error } = await admin.from("plans").update(row).eq("id", id);
    if (error) {
      return { ok: false, error: dbError("تعذر تعديل الخطة", error) };
    }
  } else {
    const planId = `plan_${Date.now().toString(36)}`;
    const { error } = await admin.from("plans").insert({ ...row, id: planId });
    if (error) {
      return { ok: false, error: dbError("تعذر إنشاء الخطة", error) };
    }
  }

  invalidateServerCache();
  revalidatePath("/admin");
  return { ok: true };
}

const togglePlanSchema = z.object({
  planId: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,23}$/, "معرّف خطة غير صالح"),
  isActive: z.boolean()
});

export async function adminTogglePlan(
  input: z.input<typeof togglePlanSchema>
): Promise<AdminActionResult> {
  const parsed = togglePlanSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" };
  }

  const guard = await requireAdminContext();
  if (!guard.ok) return { ok: false, error: guard.error };
  const { admin } = guard.ctx;

  const { error } = await admin
    .from("plans")
    .update({ is_active: parsed.data.isActive, updated_at: new Date().toISOString() })
    .eq("id", parsed.data.planId);
  if (error) {
    return { ok: false, error: dbError("تعذر تحديث حالة الخطة", error) };
  }

  invalidateServerCache();
  revalidatePath("/admin");
  return { ok: true };
}
