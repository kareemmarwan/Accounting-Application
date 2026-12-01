import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "@/core/supabase/env";
import { getSupabaseServerClient } from "@/core/supabase/server";
import { getSessionUser } from "@/features/auth/server/session";
import {
  type PlanRecord
} from "@/features/subscription/plans";

export interface AdminBusinessRow {
  id: string;
  name: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  plan: string;
  subscriptionStatus: string;
  trialEndsAt: string | null;
  createdAt: string;
  activeMembers: number;
}

export interface AdminRequestRow {
  id: string;
  businessId: string;
  businessName: string;
  plan: string;
  requestedAt: string;
  requesterName: string;
}

export interface AdminUserRow {
  id: string;
  email: string;
  fullName: string;
  ownedBusinesses: number;
  memberships: number;
  isPlatformAdmin: boolean;
  createdAt: string;
}

export interface AdminActiveSubscription {
  plan: string;
  monthlyPrice: number | null;
  basePrice: number | null;
  discountPercent: number;
  periodEnd: string | null;
}

export interface AdminOverview {
  businesses: AdminBusinessRow[];
  requests: AdminRequestRow[];
  users: AdminUserRow[];
  plans: PlanRecord[];
  activeSubscriptions: Record<string, AdminActiveSubscription>;
}

export async function fetchPlanCatalog(): Promise<PlanRecord[]> {
  const admin = getAdminServiceClient();
  if (!admin) return [];
  const { data, error } = await admin
    .from("plans")
    .select("id, label, price_shekel, max_members, trial_days, tagline, is_active, sort_order")
    .order("sort_order", { ascending: true });
  if (error) return [];
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    label: String(row.label),
    priceShekel: Number(row.price_shekel ?? 0),
    maxMembers: Number(row.max_members ?? 1),
    trialDays: Number(row.trial_days ?? 0),
    tagline: String(row.tagline ?? ""),
    isActive: Boolean(row.is_active),
    sortOrder: Number(row.sort_order ?? 100)
  }));
}

export type AdminOverviewResult =
  | { ok: true; overview: AdminOverview }
  | { ok: false; error: string };

export function getAdminServiceClient(): SupabaseClient | null {
  const config = getSupabaseConfig();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!config || !serviceKey) return null;
  return createClient(config.url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
}

export async function isPlatformAdmin(): Promise<boolean> {
  const user = await getSessionUser();
  const supabase = getSupabaseServerClient();
  if (!user || !supabase) return false;
  const { data } = await supabase
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();
  return data !== null;
}

interface BusinessRow {
  id: string;
  name: string;
  owner_id: string;
  plan: string | null;
  subscription_status: string | null;
  trial_ends_at: string | null;
  created_at: string;
  deleted_at: string | null;
}

interface MemberRow {
  business_id: string;
  user_id: string;
  status: string | null;
}

interface SubscriptionRow {
  id: string;
  business_id: string;
  plan: string;
  status: string;
  requested_by: string;
  requested_at: string;
}

function fetchError(
  source: string,
  error: { code: string | null | undefined; message: string }
): string {
  return `تعذر جلب ${source} (${error.code ?? "خطأ"}): ${error.message.slice(0, 160)}`;
}

export async function fetchAdminOverview(): Promise<AdminOverviewResult> {
  const admin = getAdminServiceClient();
  if (!admin) {
    return {
      ok: false,
      error: "خدمة الإدارة غير مهيأة — أضف SUPABASE_SERVICE_ROLE_KEY إلى .env.local"
    };
  }

  const [businessesRes, membersRes, subsRes, profilesRes, usersRes, plansRes, activeSubsRes] =
    await Promise.all([
      admin
        .from("businesses")
        .select(
          "id, name, owner_id, plan, subscription_status, trial_ends_at, created_at, deleted_at"
        )
        .order("created_at", { ascending: false }),
      admin.from("business_members").select("business_id, user_id, status"),
      admin
        .from("subscriptions")
        .select("id, business_id, plan, status, requested_by, requested_at"),
      admin.from("profiles").select("id, full_name"),
      admin.auth.admin.listUsers({ perPage: 200 }),
      admin
        .from("plans")
        .select("id, label, price_shekel, max_members, trial_days, tagline, is_active, sort_order")
        .order("sort_order", { ascending: true }),
      admin
        .from("subscriptions")
        .select("business_id, plan, base_price, monthly_price, discount_percent, period_end")
        .eq("status", "active")
        .order("updated_at", { ascending: false })
    ]);

  if (businessesRes.error) {
    return { ok: false, error: fetchError("المشاريع", businessesRes.error) };
  }
  if (membersRes.error) {
    return { ok: false, error: fetchError("الأعضاء", membersRes.error) };
  }
  if (subsRes.error) {
    return { ok: false, error: fetchError("الاشتراكات", subsRes.error) };
  }
  if (usersRes.error) {
    return { ok: false, error: fetchError("المستخدمين", usersRes.error) };
  }

  const businesses = (businessesRes.data ?? []) as BusinessRow[];
  const members = (membersRes.data ?? []) as MemberRow[];
  const subscriptions = (subsRes.data ?? []) as SubscriptionRow[];

  const emailById = new Map<string, string>();
  for (const authUser of usersRes.data.users) {
    if (authUser.email) emailById.set(authUser.id, authUser.email);
  }

  const nameById = new Map<string, string>();
  for (const profile of (profilesRes.data ?? []) as Array<{
    id: string;
    full_name: string | null;
  }>) {
    if (profile.full_name) nameById.set(profile.id, profile.full_name);
  }

  const memberCount = new Map<string, number>();
  for (const member of members) {
    if (member.status !== "active" && member.status !== "invited") continue;
    memberCount.set(
      member.business_id,
      (memberCount.get(member.business_id) ?? 0) + 1
    );
  }

  const rows: AdminBusinessRow[] = businesses.map((row) => ({
    id: row.id,
    name: row.name,
    ownerId: row.owner_id,
    ownerEmail: emailById.get(row.owner_id) ?? "",
    ownerName: nameById.get(row.owner_id) ?? "",
    plan: row.plan ?? "free",
    subscriptionStatus: row.subscription_status ?? "trialing",
    trialEndsAt: row.trial_ends_at,
    createdAt: row.created_at,
    activeMembers: memberCount.get(row.id) ?? 0
  }));

  const businessNameById = new Map(rows.map((row) => [row.id, row.name]));
  const requests: AdminRequestRow[] = subscriptions
    .filter((sub) => sub.status === "requested")
    .map((sub) => ({
      id: sub.id,
      businessId: sub.business_id,
      businessName: businessNameById.get(sub.business_id) ?? sub.business_id,
      plan: sub.plan,
      requestedAt: sub.requested_at,
      requesterName:
        nameById.get(sub.requested_by) ?? emailById.get(sub.requested_by) ?? ""
    }));

  const ownedByUser = new Map<string, number>();
  for (const row of businesses) {
    if (row.deleted_at) continue;
    ownedByUser.set(row.owner_id, (ownedByUser.get(row.owner_id) ?? 0) + 1);
  }

  const memberOfByUser = new Map<string, number>();
  for (const member of members) {
    if (member.status !== "active" && member.status !== "invited") continue;
    memberOfByUser.set(
      member.user_id,
      (memberOfByUser.get(member.user_id) ?? 0) + 1
    );
  }

  const platformAdminIds = new Set<string>();
  const adminsRes = await admin.from("platform_admins").select("user_id");
  if (!adminsRes.error) {
    for (const row of (adminsRes.data ?? []) as Array<{ user_id: string }>) {
      platformAdminIds.add(row.user_id);
    }
  }

  const users: AdminUserRow[] = usersRes.data.users
    .map((authUser) => ({
      id: authUser.id,
      email: authUser.email ?? "",
      fullName: nameById.get(authUser.id) ?? "",
      ownedBusinesses: ownedByUser.get(authUser.id) ?? 0,
      memberships: memberOfByUser.get(authUser.id) ?? 0,
      isPlatformAdmin: platformAdminIds.has(authUser.id),
      createdAt: authUser.created_at ?? ""
    }))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const plans: PlanRecord[] = ((plansRes.data ?? []) as Array<Record<string, unknown>>).map(
    (row) => ({
      id: String(row.id),
      label: String(row.label),
      priceShekel: Number(row.price_shekel ?? 0),
      maxMembers: Number(row.max_members ?? 1),
      trialDays: Number(row.trial_days ?? 0),
      tagline: String(row.tagline ?? ""),
      isActive: Boolean(row.is_active),
      sortOrder: Number(row.sort_order ?? 100)
    })
  );

  const activeSubscriptions: Record<string, AdminActiveSubscription> = {};
  for (const row of (activeSubsRes.data ?? []) as Array<Record<string, unknown>>) {
    const bid = String(row.business_id ?? "");
    if (!bid || activeSubscriptions[bid]) continue;
    activeSubscriptions[bid] = {
      plan: String(row.plan ?? ""),
      monthlyPrice: row.monthly_price === null || row.monthly_price === undefined ? null : Number(row.monthly_price),
      basePrice: row.base_price === null || row.base_price === undefined ? null : Number(row.base_price),
      discountPercent: Number(row.discount_percent ?? 0),
      periodEnd: (row.period_end as string | null) ?? null
    };
  }

  return {
    ok: true,
    overview: { businesses: rows, requests, users, plans, activeSubscriptions }
  };
}
