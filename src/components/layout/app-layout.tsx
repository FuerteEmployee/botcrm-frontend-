import { useEffect, useState } from "react";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { UpdatePrompt } from "@/components/shared/app-update";
import { AppSidebar } from "./app-sidebar";
import { AppHeader } from "./app-header";
import { SubscriptionGate } from "./subscription-gate";
import { useAuth } from "@/hooks/use-auth";
import { useFeatureToggles, featureKeyForPath } from "@/hooks/use-feature-toggles";
import { toast } from "sonner";
import { useActivityConfig } from "@/services/activity-service";
import { startAdminLocation, stopAdminLocation } from "@/lib/client-identity";

// Pages a sub-admin may never reach regardless of their permission map.
const ADMIN_ONLY_PAGES = new Set(["users", "activity-log"]);

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const { isAuthenticated, session } = useAuth();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // When the company owner asked for it (Activity log page), this device's
  // location goes with each change made in the panel.
  const isPanel = session?.role === "admin" || session?.role === "subadmin";
  const { data: activityConfig } = useActivityConfig(isMounted && isAuthenticated && isPanel);
  useEffect(() => {
    if (activityConfig?.askLocation) startAdminLocation();
    else stopAdminLocation();
    return () => stopAdminLocation();
  }, [activityConfig?.askLocation]);

  useEffect(() => {
    if (!isMounted) return;

    if (!isAuthenticated) {
      navigate({ to: "/login" });
      return;
    }
    if (session?.role !== "admin" && session?.role !== "subadmin") {
      navigate({ to: "/user" });
      return;
    }

    // Sub-admins can only open pages their permission map allows.
    if (session?.role === "subadmin") {
      const perms = session.permissions || {};
      const pageKey = pathname.split("/")[1] || "dashboard";
      const allowed = !ADMIN_ONLY_PAGES.has(pageKey) && perms[pageKey]?.view === true;

      if (!allowed) {
        const firstAllowed = Object.keys(perms).find((k) => perms[k]?.view);
        toast.error("You don't have access to that page");
        navigate({ to: (firstAllowed ? `/${firstAllowed}` : "/login") as string });
      }
    }
  }, [isMounted, isAuthenticated, session, navigate, pathname]);

  // A page whose feature the super admin switched off for this tenant is
  // hidden from the sidebar; this stops it being reached by URL too. Waits for
  // the server's answer so the defaults never bounce anyone.
  const { isFeatureEnabled, isLoaded: togglesLoaded } = useFeatureToggles();
  useEffect(() => {
    if (!isMounted || !togglesLoaded) return;
    const key = featureKeyForPath(pathname);
    if (key && !isFeatureEnabled(key)) {
      toast.error("That feature is not enabled for your organisation");
      navigate({ to: "/dashboard" });
    }
  }, [isMounted, togglesLoaded, pathname, isFeatureEnabled, navigate]);


  return (
    <div className="h-screen flex w-full overflow-hidden bg-muted/20 selection:bg-primary/20 selection:text-primary fixed inset-0">
      <AppSidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-background relative">
        <AppHeader onMenuClick={() => setSidebarOpen(true)} />
        <main className="flex-1 overflow-y-auto scrollbar-thin">
          <div className="px-5 sm:px-6 pt-5 sm:pt-6 pb-24 sm:pb-8 max-w-[1440px] w-full mx-auto">
            <SubscriptionGate>
              <Outlet />
              {/* Admins run the same web bundle as employees and fall just as
                  far behind without being told. */}
              <UpdatePrompt />
            </SubscriptionGate>
          </div>
        </main>
      </div>
    </div>
  );
}
