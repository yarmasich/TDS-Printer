<script setup lang="ts">
/**
 * The sign-in pages' frame: the mark with "TDS Printer", one glass card with
 * the title, then the page's notice, its fields and, under the card, its
 * footer; the theme button in the corner. Presentational only: each page
 * keeps its own script (pages/StationLogin.vue, pages/AdminLogin.vue) and so
 * does the connection screen (ConnectionGate.vue).
 *
 * App.vue already stands every sign-in route on the admin's backdrop
 * (`.op-shell.admin-backdrop`, `tds-operator` on <html>), so this renders
 * only its own <main>. No bar above the card.
 *
 * Pieces the pages share are classes styled here, every one under
 * `.login-shell` so nothing leaks: `ls-note` (the notice box; `ls-note--danger`
 * opaque danger), `ls-field` + `ls-label` + `ls-hint` (one labelled row),
 * `ls-error` (the opaque danger panel under the button), `ls-submit` (the
 * full-width button), `ls-link` (a link in the card or the footer).
 */
import BrandMark from "@/components/BrandMark.vue";
import ThemeToggle from "@/components/ThemeToggle.vue";

defineProps<{ title: string }>();
</script>

<template>
  <main class="login-shell">
    <div class="login-shell__corner">
      <ThemeToggle variant="glass" />
    </div>
    <div class="login-shell__col">
      <div class="login-shell__brand">
        <BrandMark :size="44" />
        <span class="login-shell__name">TDS Printer</span>
      </div>
      <section class="login-shell__card" aria-labelledby="login-shell-title">
        <h1 id="login-shell-title" class="login-shell__title">{{ title }}</h1>
        <div v-if="$slots.notice" class="login-shell__notice">
          <slot name="notice" />
        </div>
        <slot />
      </section>
      <div v-if="$slots.footer" class="login-shell__footer">
        <slot name="footer" />
      </div>
    </div>
  </main>
</template>

<style scoped>
.login-shell {
  position: relative;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  min-height: 100vh;
  min-height: 100dvh;
  padding:
    max(16px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right))
    max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
  color: var(--tds-ink);
}

.login-shell__corner {
  position: absolute;
  top: max(16px, env(safe-area-inset-top));
  right: max(16px, env(safe-area-inset-right));
  display: grid;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 11px;
  background: var(--tds-glass);
}

/* Centred as one column. On a phone the brand clears the corner button
   sideways; on a short screen the column still starts below it. */
.login-shell__col {
  width: min(100%, 440px);
  padding-block: 8px;
}
@media (max-height: 640px) {
  .login-shell__col {
    padding-top: 44px;
  }
}

.login-shell__brand {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin: 0 0 18px;
}
.login-shell__name {
  font: 600 26px/1 var(--admin-font-display);
  letter-spacing: 0.01em;
}

.login-shell__card {
  padding: 26px 26px 22px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 22px;
  background: var(--tds-glass-strong);
  box-shadow: inset 0 1px 0 var(--tds-glass-shine), var(--tds-glass-shadow);
}

.login-shell__title {
  margin: 0 0 14px;
  font: 600 30px/1.1 var(--admin-font-display);
  overflow-wrap: break-word;
}

.login-shell__notice {
  margin-bottom: 16px;
}

/* On the bare backdrop: the muted ink that holds contrast there. */
.login-shell__footer {
  margin-top: 16px;
  color: var(--admin-page-muted);
  font-size: 0.97em;
  line-height: 1.45;
  text-align: center;
}

@media (max-width: 599.98px) {
  .login-shell__card {
    padding: 22px 18px 18px;
  }
  .login-shell__title {
    font-size: 26px;
  }
}
</style>

<style>
/* Shared pieces for the pages' own markup (slot content), each under
   .login-shell so nothing reaches another page. Tokens only. */
.login-shell .ls-note {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  column-gap: 10px;
  margin: 0;
  padding: 10px 12px 11px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 12px;
  background: var(--tds-glass-sunken);
  font-size: 0.97em;
  line-height: 1.4;
}
.login-shell .ls-note > .pi {
  margin-top: 3px;
  color: var(--tds-accent-ink);
  font-size: 15px;
}
.login-shell .ls-note b {
  font-weight: 600;
}
.login-shell .ls-note__more {
  display: block;
  color: var(--tds-ink-2);
}
/* Opaque: state colour never sits on glass over the backdrop. */
.login-shell .ls-note--danger {
  border-color: var(--tds-danger-edge);
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
}
.login-shell .ls-note--danger > .pi {
  color: var(--tds-danger);
}
.login-shell .ls-note code {
  font-family: var(--op-mono, ui-monospace, monospace);
  font-size: 0.92em;
  overflow-wrap: anywhere;
}

.login-shell .ls-field {
  display: block;
  margin-top: 16px;
}
.login-shell .ls-label {
  display: block;
  margin: 0 0 6px;
  font-size: 0.97em;
  font-weight: 500;
  color: var(--tds-ink);
}
.login-shell .ls-hint {
  display: block;
  font-size: 13.5px;
  line-height: 1.4;
  color: var(--tds-ink-2);
}

.login-shell .ls-submit {
  width: 100%;
}

.login-shell .ls-error {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  column-gap: 10px;
  margin: 12px 0 0;
  padding: 10px 12px 11px;
  border: 1px solid var(--tds-danger-edge);
  border-radius: 12px;
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
  font-weight: 500;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}
.login-shell .ls-error > .pi {
  margin-top: 3px;
  font-size: 15px;
}

.login-shell .ls-link {
  color: var(--tds-accent-ink);
  font-weight: 600;
  text-decoration: none;
  border-radius: 4px;
}
.login-shell .ls-link:hover {
  text-decoration: underline;
}
.login-shell .ls-link:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
</style>
