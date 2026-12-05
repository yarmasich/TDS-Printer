import { createRouter, createWebHistory, type RouteRecordRaw } from "vue-router";
import { useStationAuth } from "@/stores/stationAuth";
import { useAuth } from "@/stores/auth";
import { deviceStorage, keptSignOutWhy } from "@/api/client";
import { elsewhereTarget, whyFor, writeLastMode } from "@/data/signIn";

const routes: RouteRecordRaw[] = [
  { path: "/login", name: "station-login", component: () => import("@/pages/StationLogin.vue"), meta: { title: "Station sign-in" } },
  {
    path: "/",
    name: "print",
    component: () => import("@/pages/PrintPanel.vue"),
    meta: { title: "Print" },
  },
  {
    path: "/admin/login",
    name: "admin-login",
    component: () => import("@/pages/AdminLogin.vue"),
    meta: { title: "Admin sign-in" },
  },
  {
    path: "/admin",
    name: "admin",
    component: () => import("@/pages/Admin.vue"),
    meta: { title: "Admin", requiresAdmin: true },
  },
  {
    path: "/kiosk",
    name: "kiosk",
    component: () => import("@/pages/KioskPanel.vue"),
    meta: { title: "Kiosk", kiosk: true },
  },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach(async (to) => {
  if (to.name === "print" || to.name === "kiosk") {
    const station = useStationAuth();
    await station.restore();
    // A 401 says why (the session ended, or an administrator revoked it). No
    // answer at all (reachable false, nothing in memory) lands on the same
    // page, which then shows "Can't reach the print server" instead of the
    // form and comes back here by itself.
    if (station.error || (station.required && !station.station)) {
      const query: Record<string, string> = { redirect: to.fullPath };
      if (station.error) query.why = whyFor(station.error);
      return { path: "/login", query };
    }
  }
  const auth = useAuth();
  auth.load();
  if (to.meta.requiresAdmin && !auth.isAuthenticated) {
    return {
      path: "/admin/login",
      query: { redirect: to.fullPath },
    };
  }
  if (to.name === "admin-login" && auth.isAuthenticated) {
    return (to.query.redirect as string) || "/admin";
  }
});

router.afterEach((to) => {
  const t = (to.meta?.title as string | undefined) ?? "TDS Printer";
  document.title = `${t} — TDS Printer`;
  // A sign-in with no redirect returns to the mode last used on this device.
  writeLastMode(deviceStorage(), to.name);
});

/**
 * Signed out in another tab: the kept sign-in this tab shares was removed
 * (sign-out, or a 401 there). This tab signs out too, and Print or Kiosk
 * opens the sign-in page with the reason that tab left and the way back to
 * this mode.
 */
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.storageArea && event.storageArea !== deviceStorage()) return;
    if (!useStationAuth().signedOutElsewhere(event)) return;
    const current = router.currentRoute.value;
    if (current.name === "print" || current.name === "kiosk") void router.replace(elsewhereTarget(current.path, keptSignOutWhy()));
  });
}
