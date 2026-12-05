/*
 * Runs before first paint (a classic script in <head>, served from this
 * origin, so the production CSP `script-src 'self'` allows it; an inline
 * script is refused there). It sets the classes the stylesheet keys off:
 *
 *   tds-dark      the resolved theme: stored preference, else the OS. Kept in
 *                 step with resolveDark() in src/stores/theme.ts, which owns
 *                 the class from mount on. A tablet woken in a dark data hall
 *                 must not flash a white screen.
 *   tds-admin     the skin, on every page (index.html has it too).
 *   tds-operator  Print, Kiosk and both sign-in pages: operator sizes.
 *   tds-kiosk     Kiosk: the kiosk's sizes.
 *
 * The page classes mirror pathClasses() in src/data/operatorShell.ts, and
 * App.vue keeps them in step on navigation. tests/operator-shell.test.mjs
 * runs this file against both.
 */
(function () {
  var root = document.documentElement.classList;
  root.add("tds-admin");

  var path = location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/" || path === "/kiosk" || path === "/login" || path === "/admin/login") {
    root.add("tds-operator");
  }
  if (path === "/kiosk") root.add("tds-kiosk");

  try {
    var p = localStorage.getItem("tds-theme");
    if (p === "dark" || (p !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches)) {
      root.add("tds-dark");
    }
  } catch (e) {
    /* storage or matchMedia unavailable: light is the safe default */
  }
})();
