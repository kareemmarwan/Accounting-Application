"use client";

import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { CloudOff, RefreshCw, TriangleAlert, Wifi, WifiOff } from "lucide-react";
import { useSyncEngine } from "@/core/sync/use-sync-engine";
import { getDB } from "@/core/db/db";
import { initSyncEngine, startSyncHeartbeat, syncBusiness } from "@/core/sync/client";

type ConnectionState = "unknown" | "online" | "offline";

export function ConnectionStatus() {
  const [state, setState] = useState<ConnectionState>("unknown");
  const businesses = useLiveQuery(() => getDB().businesses.toArray(), []);
  const businessId = useMemo(() => {
    const sorted = [...(businesses ?? [])].sort(
      (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)
    );
    return sorted[0]?.id ?? null;
  }, [businesses]);
  const sync = useSyncEngine(businessId);

  useEffect(() => {
    setState(navigator.onLine ? "online" : "offline");
    const goOnline = () => setState("online");
    const goOffline = () => setState("offline");
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);

    initSyncEngine(() => businessId);
    const stopHeartbeat = startSyncHeartbeat(() => businessId);

    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      stopHeartbeat();
    };
  }, [businessId]);

  if (state === "unknown") {
    return (
      <span
        className="inline-flex h-8 w-20 items-center justify-center rounded-full border border-border bg-muted-foreground/5 text-xs text-muted"
        aria-hidden
      >
        ...
      </span>
    );
  }

  const online = state === "online";
  const showPending = sync.pendingOps > 0;
  const syncingNow = sync.status === "syncing" && online;
  const blocked =
    sync.failedOps > 0 || (sync.sessionExpired && sync.pendingOps > 0);

  const retry = () => businessId && void syncBusiness(businessId);

  return (
    <div className="flex items-center gap-1.5">
      {showPending && (
        <button
          type="button"
          onClick={retry}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium ${
            blocked
              ? "border-danger/40 bg-danger/10 text-danger"
              : sync.conflicts > 0
                ? "border-danger/40 bg-danger/10 text-danger"
                : "border-primary-200 bg-primary-50 text-primary-700"
          }`}
          title={
            blocked
              ? `${sync.lastError ?? "تعذر المزامنة"} — انقر لإعادة المحاولة`
              : sync.conflicts > 0
                ? sync.lastError ?? "تعارضات — انقر للمزامنة الآن"
                : "انقر للمزامنة الآن"
          }
        >
          {blocked ? (
            <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
          ) : sync.conflicts > 0 ? (
            <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <RefreshCw
              className={`h-3.5 w-3.5 ${syncingNow ? "animate-spin" : ""}`}
              aria-hidden
            />
          )}
          {blocked
            ? "تعذر المزامنة"
            : sync.conflicts > 0
              ? "تعارضات"
              : `${sync.pendingOps} بانتظار المزامنة`}
        </button>
      )}
      {online && !sync.configured && !showPending && (
        <span
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted-foreground/5 px-3 py-1.5 text-xs text-muted"
          title="أضف مفاتيح Supabase إلى .env.local لتفعيل المزامنة السحابية"
        >
          <CloudOff className="h-3.5 w-3.5" aria-hidden />
          محلي فقط
        </span>
      )}
      <span
        role="status"
        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium ${
          online
            ? "border-primary-200 bg-primary-50 text-primary-700"
            : "border-warning/30 bg-warning/10 text-warning"
        }`}
      >
        {online ? (
          <Wifi className="h-3.5 w-3.5" aria-hidden />
        ) : (
          <WifiOff className="h-3.5 w-3.5" aria-hidden />
        )}
        {online ? "متصل" : "غير متصل"}
      </span>
    </div>
  );
}
