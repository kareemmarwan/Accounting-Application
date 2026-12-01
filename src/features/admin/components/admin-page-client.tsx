"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Ban,
  CalendarPlus,
  Check,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X
} from "lucide-react";
import {
  adminActivateSubscription,
  adminCancelSubscription,
  adminDeleteBusiness,
  adminDeleteUser,
  adminExtendTrial,
  adminRejectRequest,
  adminTogglePlan,
  adminUpsertPlan
} from "@/features/admin/server/actions";
import type {
  AdminBusinessRow,
  AdminOverview,
  AdminUserRow
} from "@/features/admin/services/admin-service";
import { Modal } from "@/components/ui/modal";
import {
  computeEffectivePlan,
  planLabelFor,
  type PlanRecord
} from "@/features/subscription/plans";

const STATUS_LABELS: Record<string, string> = {
  trialing: "تجربة",
  active: "فعّال",
  past_due: "متأخر",
  canceled: "موقوف"
};

const STATUS_STYLES: Record<string, string> = {
  trialing: "border-warning/40 bg-warning/10 text-warning",
  active: "border-primary/40 bg-primary-50 text-primary-800",
  past_due: "border-danger/40 bg-danger/10 text-danger",
  canceled: "border-border bg-muted/10 text-muted"
};

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function planLabel(plan: string, catalog: PlanRecord[]): string {
  return planLabelFor(plan, catalog);
}

function trialDaysLeft(trialEndsAt: string | null): number {
  if (!trialEndsAt) return 0;
  return Math.max(0, Math.ceil((Date.parse(trialEndsAt) - Date.now()) / 86_400_000));
}

type Feedback = { type: "ok" | "err"; text: string };
type ActionResult = { ok: boolean; error?: string };

const inputClass =
  "rounded-xl border border-border bg-surface px-3 py-2 text-sm outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20";

export function AdminPageClient({ overview }: { overview: AdminOverview }) {
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busy, setBusy] = useState(false);
  const [planChoices, setPlanChoices] = useState<Record<string, string>>({});
  const [monthChoices, setMonthChoices] = useState<Record<string, string>>({});
  const [businessToDelete, setBusinessToDelete] = useState<AdminBusinessRow | null>(null);
  const [userToDelete, setUserToDelete] = useState<AdminUserRow | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [planModal, setPlanModal] = useState<PlanRecord | "new" | null>(null);
  const [planForm, setPlanForm] = useState({
    label: "",
    priceShekel: "29",
    maxMembers: "2",
    trialDays: "0",
    tagline: "",
    sortOrder: "100",
    isActive: true
  });
  const [discountChoices, setDiscountChoices] = useState<Record<string, string>>({});
  const [priceChoices, setPriceChoices] = useState<Record<string, string>>({});
  const [savingPlan, setSavingPlan] = useState(false);

  const deleteConfirmMatches =
    (businessToDelete !== null && deleteConfirm.trim() === businessToDelete.name) ||
    (userToDelete !== null && deleteConfirm.trim() === userToDelete.email);

  async function confirmDelete(): Promise<void> {
    if (!businessToDelete && !userToDelete) return;
    setDeleting(true);
    const result = businessToDelete
      ? await adminDeleteBusiness({
          businessId: businessToDelete.id,
          confirmName: deleteConfirm.trim()
        })
      : await adminDeleteUser({
          userId: (userToDelete as AdminUserRow).id,
          confirmEmail: deleteConfirm.trim()
        });
    setDeleting(false);
    setBusinessToDelete(null);
    setUserToDelete(null);
    setDeleteConfirm("");
    setFeedback(
      result.ok
        ? { type: "ok", text: "تم الحذف نهائياً" }
        : { type: "err", text: result.error ?? "حدث خطأ غير متوقع" }
    );
  }

  const requestsByBusiness = new Map(
    overview.requests.map((request) => [request.businessId, request])
  );

  async function run(
    action: () => Promise<ActionResult>,
    okText: string
  ): Promise<void> {
    setBusy(true);
    setFeedback(null);
    const result = await action();
    setBusy(false);
    setFeedback(
      result.ok
        ? { type: "ok", text: okText }
        : { type: "err", text: result.error ?? "حدث خطأ غير متوقع" }
    );
  }

  function planFor(businessId: string, fallback: string): string {
    const chosen = planChoices[businessId];
    if (chosen && overview.plans.some((plan) => plan.id === chosen && plan.isActive)) {
      return chosen;
    }
    const fallbackPlan = overview.plans.find(
      (plan) => plan.id === fallback && plan.isActive
    );
    return fallbackPlan?.id ?? overview.plans.find((plan) => plan.isActive)?.id ?? "basic";
  }

  function discountFor(businessId: string): number {
    const value = Number(discountChoices[businessId] ?? 0);
    if (!Number.isFinite(value)) return 0;
    return Math.min(100, Math.max(0, Math.round(value)));
  }

  function customPriceFor(businessId: string): number | undefined {
    const raw = priceChoices[businessId];
    if (raw === undefined || raw.trim() === "") return undefined;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) return undefined;
    return Math.round(value * 100) / 100;
  }

  function openPlanModal(plan: PlanRecord | "new"): void {
    if (plan === "new") {
      setPlanForm({
        label: "",
        priceShekel: "29",
        maxMembers: "2",
        trialDays: "0",
        tagline: "",
        sortOrder: "100",
        isActive: true
      });
    } else {
      setPlanForm({
        label: plan.label,
        priceShekel: String(plan.priceShekel),
        maxMembers: String(plan.maxMembers),
        trialDays: String(plan.trialDays),
        tagline: plan.tagline,
        sortOrder: String(plan.sortOrder),
        isActive: plan.isActive
      });
    }
    setPlanModal(plan);
  }

  async function savePlan(): Promise<void> {
    if (planModal === null) return;
    const editing = planModal !== "new" ? planModal : null;
    setSavingPlan(true);
    const result = await adminUpsertPlan({
      id: editing?.id,
      label: planForm.label,
      priceShekel: Number(planForm.priceShekel),
      maxMembers: Number(planForm.maxMembers),
      trialDays: Number(planForm.trialDays),
      tagline: planForm.tagline,
      sortOrder: Number(planForm.sortOrder),
      isActive: planForm.isActive
    });
    setSavingPlan(false);
    if (result.ok) {
      setPlanModal(null);
      setFeedback({ type: "ok", text: editing ? "تم تعديل الخطة" : "تم إنشاء الخطة" });
    } else {
      setFeedback({ type: "err", text: result.error ?? "حدث خطأ غير متوقع" });
    }
  }

  function monthsFor(businessId: string): number {
    const value = Number(monthChoices[businessId] ?? 1);
    if (!Number.isFinite(value)) return 1;
    return Math.min(36, Math.max(1, Math.round(value)));
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-50 text-primary">
          <ShieldCheck className="h-5 w-5" aria-hidden />
        </span>
        <div>
          <h1 className="text-lg font-bold">لوحة إدارة المنصة</h1>
          <p className="text-xs text-muted">
            {overview.businesses.length} مشروع — {overview.users.length} مستخدم —{" "}
            {overview.requests.length} طلب معلق
          </p>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`flex items-center gap-2 rounded-xl border p-3 text-xs font-medium ${
            feedback.type === "ok"
              ? "border-primary/40 bg-primary-50 text-primary-800"
              : "border-danger/40 bg-danger/10 text-danger"
          }`}
        >
          {feedback.type === "ok" ? (
            <Check className="h-4 w-4" aria-hidden />
          ) : (
            <X className="h-4 w-4" aria-hidden />
          )}
          {feedback.text}
        </div>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-bold">طلبات الترقية المعلقة</h2>
        {overview.requests.length === 0 ? (
          <p className="rounded-xl border border-border bg-surface p-3 text-xs text-muted">
            لا توجد طلبات معلقة حالياً
          </p>
        ) : (
          overview.requests.map((request) => (
            <div
              key={request.id}
              className="card flex flex-wrap items-center justify-between gap-3 p-4"
            >
              <div>
                <p className="text-sm font-bold">{request.businessName}</p>
                <p className="text-xs text-muted">
                  يطلب الخطة {planLabel(request.plan, overview.plans)} — بتاريخ{" "}
                  {formatDate(request.requestedAt)}
                  {request.requesterName ? ` — بواسطة ${request.requesterName}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  className="btn-primary"
                  onClick={() =>
                    run(
                      () =>
                        adminActivateSubscription({
                          businessId: request.businessId,
                          plan: overview.plans.some((plan) => plan.id === request.plan)
                            ? request.plan
                            : planFor(request.businessId, request.plan),
                          months: 1,
                          requestId: request.id
                        }),
                      "تم تفعيل الاشتراك لشهر واحد"
                    )
                  }
                >
                  <Check className="h-4 w-4" aria-hidden />
                  موافقة (شهر)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className="btn-outline text-danger"
                  onClick={() =>
                    run(
                      () => adminRejectRequest({ requestId: request.id }),
                      "تم رفض الطلب"
                    )
                  }
                >
                  <X className="h-4 w-4" aria-hidden />
                  رفض
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold">إدارة الخطط</h2>
          <button type="button" className="btn-primary" onClick={() => openPlanModal("new")}>
            <Plus className="h-4 w-4" aria-hidden />
            خطة جديدة
          </button>
        </div>
        {overview.plans.length === 0 ? (
          <p className="rounded-xl border border-border bg-surface p-3 text-xs text-muted">
            لا توجد خطط — طبّق تهجيرة 0021 لتفعيل إدارة الخطط
          </p>
        ) : (
          overview.plans.map((plan) => (
            <div
              key={plan.id}
              className="card flex flex-wrap items-center justify-between gap-3 p-4"
            >
              <div>
                <p className="text-sm font-bold">
                  {plan.label}{" "}
                  {!plan.isActive && (
                    <span className="rounded-full border border-border bg-muted/10 px-2 py-0.5 text-[10px] font-bold text-muted">
                      معطّلة
                    </span>
                  )}
                </p>
                <p className="text-xs text-muted" dir="ltr">
                  {plan.id}
                </p>
                <p className="mt-1 flex flex-wrap gap-3 text-xs text-muted">
                  <span>
                    السعر: <b className="text-foreground">{plan.priceShekel}₪</b> شهرياً
                  </span>
                  <span>
                    الأعضاء: <b className="text-foreground">{plan.maxMembers}</b>
                  </span>
                  {plan.trialDays > 0 && (
                    <span>
                      تجربة: <b className="text-foreground">{plan.trialDays}</b> يوم
                    </span>
                  )}
                  {plan.tagline && <span>{plan.tagline}</span>}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => openPlanModal(plan)}
                >
                  <Pencil className="h-4 w-4" aria-hidden />
                  تعديل
                </button>
                <button
                  type="button"
                  className={`btn-outline ${plan.isActive ? "text-danger" : "text-primary"}`}
                  disabled={busy}
                  onClick={() =>
                    run(
                      () =>
                        adminTogglePlan({ planId: plan.id, isActive: !plan.isActive }),
                      plan.isActive ? "تم تعطيل الخطة" : "تم تنشيط الخطة"
                    )
                  }
                >
                  {plan.isActive ? "تعطيل" : "تنشيط"}
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-bold">كل المشاريع</h2>
        {overview.businesses.map((business) => {
          const effectivePlan = computeEffectivePlan(
            business.plan,
            business.subscriptionStatus,
            business.trialEndsAt
          );
          const pendingRequest = requestsByBusiness.get(business.id);
          const planChoice = planFor(business.id, business.plan);
          const daysLeft = trialDaysLeft(business.trialEndsAt);
          const activeSub = overview.activeSubscriptions[business.id];
          const selectablePlans = overview.plans.filter((plan) => plan.isActive);

          return (
            <div key={business.id} className="card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold">{business.name}</p>
                  <p className="text-xs text-muted">
                    {business.ownerEmail || business.ownerName || business.ownerId}
                  </p>
                </div>
                <span
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                    STATUS_STYLES[business.subscriptionStatus] ??
                    STATUS_STYLES.canceled
                  }`}
                >
                  {STATUS_LABELS[business.subscriptionStatus] ??
                    business.subscriptionStatus}
                  {business.subscriptionStatus === "trialing" && daysLeft > 0
                    ? ` — ${daysLeft} يوم`
                    : ""}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-1 text-xs text-muted sm:grid-cols-4">
                <span>
                  الخطة الفعّالة:{" "}
                  <b className="text-foreground">
                    {planLabel(effectivePlan, overview.plans)}
                  </b>
                </span>
                <span>
                  الأعضاء:{" "}
                  <b className="text-foreground">{business.activeMembers}</b>
                </span>
                <span>انتهاء التجربة: {formatDate(business.trialEndsAt)}</span>
                <span>أُنشئ: {formatDate(business.createdAt)}</span>
              </div>

              {pendingRequest && (
                <p className="mt-3 rounded-xl border border-warning/40 bg-warning/10 p-2 text-xs text-warning">
                  طلب ترقية معلق إلى {planLabel(pendingRequest.plan, overview.plans)}
                </p>
              )}

              {activeSub && (
                <p className="mt-3 rounded-xl border border-primary/40 bg-primary-50 p-2 text-xs text-primary-800">
                  اشتراك فعّال: {planLabel(activeSub.plan, overview.plans)}
                  {activeSub.monthlyPrice !== null
                    ? ` — ${activeSub.monthlyPrice}₪ شهرياً`
                    : ""}
                  {activeSub.discountPercent > 0
                    ? ` (خصم ${activeSub.discountPercent}%)`
                    : ""}
                  {activeSub.periodEnd ? ` — حتى ${formatDate(activeSub.periodEnd)}` : ""}
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
                <label className="sr-only" htmlFor={`plan-${business.id}`}>
                  الخطة
                </label>
                <select
                  id={`plan-${business.id}`}
                  className={`${inputClass} w-40`}
                  value={planChoice}
                  disabled={busy || selectablePlans.length === 0}
                  onChange={(event) =>
                    setPlanChoices((prev) => ({
                      ...prev,
                      [business.id]: event.target.value
                    }))
                  }
                >
                  {selectablePlans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.label} — {plan.priceShekel}₪
                    </option>
                  ))}
                </select>
                <label className="sr-only" htmlFor={`months-${business.id}`}>
                  المدة بالأشهر
                </label>
                <input
                  id={`months-${business.id}`}
                  type="number"
                  dir="ltr"
                  min={1}
                  max={36}
                  className={`${inputClass} num w-20`}
                  value={monthChoices[business.id] ?? 1}
                  disabled={busy}
                  onChange={(event) =>
                    setMonthChoices((prev) => ({
                      ...prev,
                      [business.id]: event.target.value
                    }))
                  }
                />
                <label className="sr-only" htmlFor={`discount-${business.id}`}>
                  نسبة الخصم
                </label>
                <input
                  id={`discount-${business.id}`}
                  type="number"
                  dir="ltr"
                  min={0}
                  max={100}
                  placeholder="خصم %"
                  className={`${inputClass} num w-20`}
                  value={discountChoices[business.id] ?? ""}
                  disabled={busy}
                  onChange={(event) =>
                    setDiscountChoices((prev) => ({
                      ...prev,
                      [business.id]: event.target.value
                    }))
                  }
                />
                <label className="sr-only" htmlFor={`price-${business.id}`}>
                  سعر مخصص شهرياً
                </label>
                <input
                  id={`price-${business.id}`}
                  type="number"
                  dir="ltr"
                  min={0}
                  step="0.01"
                  placeholder="سعر مخصص ₪"
                  className={`${inputClass} num w-24`}
                  value={priceChoices[business.id] ?? ""}
                  disabled={busy}
                  onChange={(event) =>
                    setPriceChoices((prev) => ({
                      ...prev,
                      [business.id]: event.target.value
                    }))
                  }
                />
                <button
                  type="button"
                  disabled={busy}
                  className="btn-primary"
                  onClick={() =>
                    run(
                      () =>
                        adminActivateSubscription({
                          businessId: business.id,
                          plan: planChoice,
                          months: monthsFor(business.id),
                          requestId: pendingRequest?.id ?? null,
                          discountPercent: discountFor(business.id),
                          monthlyPrice: customPriceFor(business.id)
                        }),
                      `تم تفعيل ${planLabel(planChoice, overview.plans)} لـ${monthsFor(business.id)} شهر`
                    )
                  }
                >
                  {pendingRequest ? "موافقة على الطلب" : "تفعيل الخطة"}
                </button>
                {business.subscriptionStatus !== "active" && (
                  <button
                    type="button"
                    disabled={busy}
                    className="btn-outline"
                    onClick={() =>
                      run(
                        () =>
                          adminExtendTrial({
                            businessId: business.id,
                            days: 30
                          }),
                        "تم تمديد التجربة 30 يوماً"
                      )
                    }
                  >
                    <CalendarPlus className="h-4 w-4" aria-hidden />
                    تمديد التجربة +30
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  className="btn-outline text-danger"
                  onClick={() =>
                    run(
                      () => adminCancelSubscription({ businessId: business.id }),
                      "تم إيقاف الاشتراك وعودة المشروع للخطة المجانية"
                    )
                  }
                >
                  <Ban className="h-4 w-4" aria-hidden />
                  إيقاف الاشتراك
                </button>
                <button
                  type="button"
                  className="btn-outline text-danger"
                  onClick={() => {
                    setDeleteConfirm("");
                    setBusinessToDelete(business);
                  }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                  حذف المشروع نهائياً
                </button>
              </div>
            </div>
          );
        })}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-bold">المستخدمون المسجلون</h2>
        {overview.users.length === 0 ? (
          <p className="rounded-xl border border-border bg-surface p-3 text-xs text-muted">
            لا يوجد مستخدمون
          </p>
        ) : (
          overview.users.map((user) => (
            <div
              key={user.id}
              className="card flex flex-wrap items-center justify-between gap-3 p-4"
            >
              <div>
                <p className="text-sm font-bold" dir="ltr">
                  {user.email || user.id}
                </p>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                  {user.fullName && <span>{user.fullName}</span>}
                  {user.isPlatformAdmin && (
                    <span className="rounded-full border border-primary/40 bg-primary-50 px-2 py-0.5 text-[10px] font-bold text-primary-800">
                      مسؤول المنصة
                    </span>
                  )}
                  <span>
                    يملك {user.ownedBusinesses} مشروع — عضو في{" "}
                    {user.memberships} مشروع
                  </span>
                  <span>مسجل: {formatDate(user.createdAt)}</span>
                </p>
              </div>
              <button
                type="button"
                className="btn-outline text-danger"
                onClick={() => {
                  setDeleteConfirm("");
                  setUserToDelete(user);
                }}
              >
                <Trash2 className="h-4 w-4" aria-hidden />
                حذف الحساب نهائياً
              </button>
            </div>
          ))
        )}
      </section>

      <Modal
        open={planModal !== null}
        onClose={() => setPlanModal(null)}
        label={planModal === "new" ? "خطة جديدة" : "تعديل الخطة"}
        size="sm"
      >
        <div className="space-y-4">
          <h3 className="text-sm font-bold">
            {planModal !== null && planModal !== "new"
              ? `تعديل الخطة: ${planModal.label}`
              : "خطة اشتراك جديدة"}
          </h3>
          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium" htmlFor="plan-label">
                اسم الخطة
              </label>
              <input
                id="plan-label"
                type="text"
                className={`${inputClass} mt-1 w-full`}
                value={planForm.label}
                onChange={(event) =>
                  setPlanForm((prev) => ({ ...prev, label: event.target.value }))
                }
                autoComplete="off"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-medium" htmlFor="plan-price">
                  السعر شهرياً (₪)
                </label>
                <input
                  id="plan-price"
                  type="number"
                  dir="ltr"
                  min={0}
                  step="0.01"
                  className={`${inputClass} num mt-1 w-full`}
                  value={planForm.priceShekel}
                  onChange={(event) =>
                    setPlanForm((prev) => ({ ...prev, priceShekel: event.target.value }))
                  }
                />
              </div>
              <div>
                <label className="text-xs font-medium" htmlFor="plan-members">
                  الحد الأقصى للأعضاء
                </label>
                <input
                  id="plan-members"
                  type="number"
                  dir="ltr"
                  min={1}
                  max={200}
                  className={`${inputClass} num mt-1 w-full`}
                  value={planForm.maxMembers}
                  onChange={(event) =>
                    setPlanForm((prev) => ({ ...prev, maxMembers: event.target.value }))
                  }
                />
              </div>
              <div>
                <label className="text-xs font-medium" htmlFor="plan-trial">
                  أيام التجربة
                </label>
                <input
                  id="plan-trial"
                  type="number"
                  dir="ltr"
                  min={0}
                  max={365}
                  className={`${inputClass} num mt-1 w-full`}
                  value={planForm.trialDays}
                  onChange={(event) =>
                    setPlanForm((prev) => ({ ...prev, trialDays: event.target.value }))
                  }
                />
              </div>
              <div>
                <label className="text-xs font-medium" htmlFor="plan-sort">
                  ترتيب العرض
                </label>
                <input
                  id="plan-sort"
                  type="number"
                  dir="ltr"
                  min={0}
                  max={9999}
                  className={`${inputClass} num mt-1 w-full`}
                  value={planForm.sortOrder}
                  onChange={(event) =>
                    setPlanForm((prev) => ({ ...prev, sortOrder: event.target.value }))
                  }
                />
              </div>
            </div>
            <div>
              <label className="text-xs font-medium" htmlFor="plan-tagline">
                وصف مختصر
              </label>
              <input
                id="plan-tagline"
                type="text"
                className={`${inputClass} mt-1 w-full`}
                value={planForm.tagline}
                onChange={(event) =>
                  setPlanForm((prev) => ({ ...prev, tagline: event.target.value }))
                }
                autoComplete="off"
              />
            </div>
            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={planForm.isActive}
                onChange={(event) =>
                  setPlanForm((prev) => ({ ...prev, isActive: event.target.checked }))
                }
              />
              خطة متاحة للاشتراك
            </label>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={savingPlan || planForm.label.trim().length < 2}
              className="btn-primary flex-1"
              onClick={() => void savePlan()}
            >
              {savingPlan ? "جارٍ الحفظ..." : planModal === "new" ? "إنشاء الخطة" : "حفظ التعديلات"}
            </button>
            <button
              type="button"
              className="btn-outline"
              disabled={savingPlan}
              onClick={() => setPlanModal(null)}
            >
              إلغاء
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={businessToDelete !== null}
        onClose={() => setBusinessToDelete(null)}
        label="تأكيد حذف المشروع"
        size="sm"
      >
        {businessToDelete && (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <span className="rounded-xl bg-danger/10 p-2.5 text-danger">
                <AlertTriangle className="h-5 w-5" aria-hidden />
              </span>
              <div>
                <h3 className="text-sm font-bold">حذف المشروع نهائياً</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  سيُحذف «{businessToDelete.name}» مع كل بياناته من الخادم
                  للأبد: الأعضاء، الحسابات المالية، المنتجات، المبيعات،
                  المشتريات، الديون، المصروفات، القيود والسجلات. لا يمكن
                  التراجع ولا الاسترجاع.
                </p>
              </div>
            </div>
            <div>
              <label className="text-xs font-medium" htmlFor="delete-confirm">
                اكتب اسم المشروع للتأكيد:{" "}
                <b className="text-foreground">{businessToDelete.name}</b>
              </label>
              <input
                id="delete-confirm"
                type="text"
                className={`${inputClass} mt-2 w-full`}
                value={deleteConfirm}
                disabled={deleting}
                onChange={(event) => setDeleteConfirm(event.target.value)}
                autoComplete="off"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!deleteConfirmMatches || deleting}
                className="btn-primary flex-1 text-danger"
                onClick={() => void confirmDelete()}
              >
                <Trash2 className="h-4 w-4" aria-hidden />
                {deleting ? "جارٍ الحذف..." : "حذف نهائي"}
              </button>
              <button
                type="button"
                className="btn-outline"
                disabled={deleting}
                onClick={() => setBusinessToDelete(null)}
              >
                إلغاء
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={userToDelete !== null}
        onClose={() => setUserToDelete(null)}
        label="تأكيد حذف الحساب"
        size="sm"
      >
        {userToDelete && (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <span className="rounded-xl bg-danger/10 p-2.5 text-danger">
                <AlertTriangle className="h-5 w-5" aria-hidden />
              </span>
              <div>
                <h3 className="text-sm font-bold">حذف الحساب نهائياً</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted" dir="ltr">
                  {userToDelete.email || userToDelete.id}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  سيُحذف الحساب وعضوياته من كل المشاريع للأبد ولا يمكن
                  التراجع.{" "}
                  {userToDelete.ownedBusinesses > 0
                    ? `تنبيه: يملك ${userToDelete.ownedBusinesses} مشروع — احذف مشاريعه أولاً.`
                    : "المستندات المسجلة باسمه ستنسب لصاحب المشروع."}
                </p>
              </div>
            </div>
            <div>
              <label className="text-xs font-medium" htmlFor="delete-user-confirm">
                اكتب بريد المستخدم للتأكيد:{" "}
                <b className="text-foreground" dir="ltr">
                  {userToDelete.email || userToDelete.id}
                </b>
              </label>
              <input
                id="delete-user-confirm"
                type="text"
                dir="ltr"
                className={`${inputClass} mt-2 w-full`}
                value={deleteConfirm}
                disabled={deleting}
                onChange={(event) => setDeleteConfirm(event.target.value)}
                autoComplete="off"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={
                  !deleteConfirmMatches ||
                  deleting ||
                  userToDelete.ownedBusinesses > 0
                }
                className="btn-primary flex-1 text-danger"
                onClick={() => void confirmDelete()}
              >
                <Trash2 className="h-4 w-4" aria-hidden />
                {deleting ? "جارٍ الحذف..." : "حذف نهائي"}
              </button>
              <button
                type="button"
                className="btn-outline"
                disabled={deleting}
                onClick={() => setUserToDelete(null)}
              >
                إلغاء
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
