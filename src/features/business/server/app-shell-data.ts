import { getSupabaseServerClient } from "@/core/supabase/server";
import { safeQuery } from "@/core/supabase/safe-query";
import { withTtlCache } from "@/core/cache/server-memory";
import {
  computeEffectivePlan,
  maxMembersFor,
  planLabelFor,
  type PlanRecord
} from "@/features/subscription/plans";

export interface SubscriptionBannerInfo {
  plan: string;
  planLabel: string;
  subscriptionStatus: string;
  trialEndsAt: string | null;
  effectivePlan: string;
  maxMembers: number;
  trialDaysLeft: number;
  inTrial: boolean;
}

const PLAN_CATALOG_TTL_MS = 300_000;

async function loadPlanCatalog(): Promise<PlanRecord[]> {
  const supabase = getSupabaseServerClient();
  if (!supabase) return [];
  const result = await withTtlCache("plans-catalog", PLAN_CATALOG_TTL_MS, async () => {
    const { data, error } = await supabase
      .from("plans")
      .select("id, label, price_shekel, max_members, trial_days, tagline, is_active, sort_order")
      .order("sort_order", { ascending: true });
    if (error) return [] as PlanRecord[];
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
  });
  return result;
}

export type NavRole = "owner" | "manager" | "accountant" | "employee" | null;

export interface AppShellData {
  role: NavRole;
  subscription: SubscriptionBannerInfo | null;
  isAdmin: boolean;
  hasBusiness: boolean;
}

const SHELL_TTL_MS = 300_000;

async function computeAppShellData(
  userId: string,
  activeId: string
): Promise<AppShellData> {
  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return { role: null, subscription: null, isAdmin: false, hasBusiness: false };
  }

  const [adminRes, membershipRes, businessRes, plans] = await Promise.all([
    safeQuery(
      () =>
        supabase
          .from("platform_admins")
          .select("user_id")
          .eq("user_id", userId)
          .maybeSingle(),
      null
    ),
    activeId
      ? safeQuery(
          () =>
            supabase
              .from("business_members")
              .select("role")
              .eq("business_id", activeId)
              .eq("user_id", userId)
              .maybeSingle(),
          null
        )
      : Promise.resolve(null),
    activeId
      ? safeQuery(
          () =>
            supabase
              .from("businesses")
              .select("plan, subscription_status, trial_ends_at")
              .eq("id", activeId)
              .maybeSingle(),
          null
        )
      : Promise.resolve(null),
    loadPlanCatalog()
  ]);

  let role: NavRole = null;
  const membershipRole = (membershipRes?.data as { role?: string } | null)?.role;
  if (
    membershipRole === "owner" ||
    membershipRole === "manager" ||
    membershipRole === "accountant" ||
    membershipRole === "employee"
  ) {
    role = membershipRole;
  }

  let subscription: SubscriptionBannerInfo | null = null;
  let hasBusiness = false;
  if (businessRes?.data) {
    const row = businessRes.data as {
      plan?: string;
      subscription_status?: string;
      trial_ends_at?: string | null;
    };
    const subscriptionStatus = row.subscription_status ?? "trialing";
    const trialEndsAt = row.trial_ends_at ?? null;
    const trialDaysLeft = trialEndsAt
      ? Math.max(0, Math.ceil((Date.parse(trialEndsAt) - Date.now()) / 86_400_000))
      : 0;
    const effectivePlan = computeEffectivePlan(
      row.plan ?? "free",
      subscriptionStatus,
      trialEndsAt
    );
    subscription = {
      plan: row.plan ?? "free",
      planLabel: planLabelFor(row.plan ?? "free", plans),
      subscriptionStatus,
      trialEndsAt,
      effectivePlan,
      maxMembers: maxMembersFor(effectivePlan),
      trialDaysLeft,
      inTrial: subscriptionStatus === "trialing" && trialDaysLeft > 0
    };
    hasBusiness = true;
  }

  return {
    role,
    subscription,
    isAdmin: Boolean(adminRes?.data),
    hasBusiness
  };
}

export function getAppShellData(
  userId: string | null,
  activeId: string | null
): Promise<AppShellData> {
  if (!userId) {
    return Promise.resolve({
      role: null,
      subscription: null,
      isAdmin: false,
      hasBusiness: false
    });
  }
  const key = `shell:${userId}:${activeId ?? "none"}`;
  return withTtlCache(key, SHELL_TTL_MS, () =>
    computeAppShellData(userId, activeId ?? "")
  );
}
