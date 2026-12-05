<script setup lang="ts">
/**
 * Station sign-in. Says why it opened (`?why=`) and where it leads, keeps
 * this device signed in unless the box is cleared (owner decision 2), counts
 * down a 429, and never shows the form while the server gives no answer: the
 * connection screen (ConnectionGate) stands in its place and comes back by
 * itself. The decisions live in data/signIn.ts.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import InputText from "primevue/inputtext";
import Button from "primevue/button";
import Checkbox from "primevue/checkbox";
import LoginShell from "@/components/operator/LoginShell.vue";
import ConnectionGate from "@/components/operator/ConnectionGate.vue";
import { deviceStorage } from "@/api/client";
import { useAuth } from "@/stores/auth";
import { useStationAuth } from "@/stores/stationAuth";
import {
  destination as leadsTo, loginStep, modeOf, readLastMode, readLastUser, readReturn, readWhy, reasonText,
  signInError, targetLine, waitText, whyFor, writeLastUser, type SignInErrorView,
} from "@/data/signIn";

const auth = useStationAuth();
const admin = useAuth();
const router = useRouter();
const route = useRoute();

/** `/` or `/kiosk` from ?redirect=, else the mode last used on this device. */
function destination() {
  return leadsTo(route.query.redirect, readLastMode(deviceStorage()));
}

const username = ref(readLastUser(deviceStorage()));
const password = ref("");
const keep = ref(true);
const reveal = ref(false);
const loading = ref(false);
const failure = ref<SignInErrorView | null>(null);
const waitLeft = ref(0);
const checked = ref(false);
const recovered = ref(false);

const step = computed(() =>
  loginStep({
    checked: checked.value,
    reachable: auth.reachable,
    required: auth.required,
    signedIn: !!auth.station,
    recovered: recovered.value,
  }),
);

/** Why the page opened: the address, else a 401 the check just met. */
const why = computed(() => readWhy(route.query.why) ?? (auth.error ? whyFor(auth.error) : null));
const reason = computed(() => reasonText(why.value));
const target = computed(() => {
  const to = destination();
  let back = null;
  try {
    back = readReturn(sessionStorage);
  } catch {
    back = null;
  }
  const same = back && back.mode === modeOf(to);
  return targetLine(to, same ? back!.site : "", same ? back!.batch : 0);
});
const errorText = computed(() => (failure.value?.kind === "wait" ? waitText(waitLeft.value) : failure.value?.text ?? ""));

// PrimeVue InputText wraps a native <input>; reach through `$el` to focus it.
const userInput = useTemplateRef<{ $el: HTMLInputElement }>("userInput");
const passInput = useTemplateRef<{ $el: HTMLInputElement }>("passInput");

/** Focus starts in the password when the username is already known. */
function focusField() {
  const active = document.activeElement;
  // The operator may already be typing, or have tapped a field: leave it.
  if (active && active !== document.body) return;
  (username.value.trim() ? passInput : userInput).value?.$el?.focus();
}

let leaving = false;
async function leave() {
  if (leaving) return;
  leaving = true;
  await router.replace(destination());
}

watch(step, async (now) => {
  if (now === "go") await leave();
  else if (now === "form") {
    await nextTick();
    focusField();
  }
});

onMounted(async () => {
  await auth.restore();
  checked.value = true;
  if (step.value === "go") await leave();
  else if (step.value === "form") {
    await nextTick();
    focusField();
  }
});

// ── 429: count down from Retry-After; the button waits with it ─────────
let waitTimer: ReturnType<typeof setInterval> | undefined;
function stopWait() {
  clearInterval(waitTimer);
  waitTimer = undefined;
  waitLeft.value = 0;
}
function startWait(seconds: number) {
  stopWait();
  const until = Date.now() + seconds * 1000;
  waitLeft.value = seconds;
  waitTimer = setInterval(() => {
    waitLeft.value = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    if (waitLeft.value > 0) return;
    stopWait();
    if (failure.value?.kind === "wait") failure.value = null;
  }, 250);
}
onBeforeUnmount(stopWait);

function nextField() {
  passInput.value?.$el?.focus();
}

async function selectPassword() {
  await nextTick();
  const el = passInput.value?.$el;
  el?.focus();
  el?.select();
}

async function submit() {
  if (loading.value || waitLeft.value > 0) return;
  const user = username.value.trim();
  const pass = typeof password.value === "string" ? password.value : String(password.value ?? "");
  if (!user) return userInput.value?.$el?.focus();
  if (!pass) return passInput.value?.$el?.focus();
  failure.value = null;
  loading.value = true;
  try {
    await auth.login(user, pass, keep.value);
    writeLastUser(deviceStorage(), user);
    await leave();
  } catch (error: unknown) {
    const view = signInError(error);
    failure.value = view;
    if (view.kind === "wait") startWait(view.wait);
    // The fields keep their values; the password is ready to be typed over.
    await selectPassword();
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <ConnectionGate v-if="step === 'offline'" @recovered="recovered = true" />

  <LoginShell v-else title="Sign in this station">
    <template v-if="reason && step === 'form'" #notice>
      <p class="ls-note" role="status" data-signin="reason">
        <i class="pi pi-info-circle" aria-hidden="true" />
        <span>
          <b>{{ reason }}</b>
          <span class="ls-note__more">{{ target }}</span>
        </span>
      </p>
    </template>

    <p v-if="step === 'checking' || step === 'go'" class="si-checking" role="status">
      <i class="pi pi-spin pi-spinner" aria-hidden="true" />
      {{ step === "go" ? "Signed in. Opening…" : "Checking this station…" }}
    </p>

    <div v-else-if="step === 'not-used'" class="si-unused">
      <p class="ls-note" data-signin="not-used">
        <i class="pi pi-info-circle" aria-hidden="true" />
        <span>This server does not use station sign-in.</span>
      </p>
      <RouterLink to="/" class="si-back">Back to Print</RouterLink>
    </div>

    <form v-else class="si-form" novalidate @submit.prevent="submit">
      <label class="ls-field" for="station-user">
        <span class="ls-label">Station username</span>
        <InputText
          id="station-user"
          ref="userInput"
          v-model="username"
          class="si-input"
          autocomplete="username"
          autocapitalize="off"
          autocorrect="off"
          :spellcheck="false"
          enterkeyhint="next"
          @keydown.enter.prevent="nextField"
        />
      </label>

      <div class="ls-field">
        <label class="ls-label" for="station-pass">Password</label>
        <div class="si-pass">
          <InputText
            id="station-pass"
            ref="passInput"
            v-model="password"
            class="si-input si-input--pass"
            :type="reveal ? 'text' : 'password'"
            autocomplete="current-password"
            autocapitalize="off"
            autocorrect="off"
            :spellcheck="false"
            enterkeyhint="go"
          />
          <button
            type="button"
            class="si-show"
            aria-controls="station-pass"
            :aria-pressed="reveal ? 'true' : 'false'"
            @pointerdown.prevent
            @click="reveal = !reveal"
          >
            <i :class="reveal ? 'pi pi-eye-slash' : 'pi pi-eye'" aria-hidden="true" />{{ reveal ? "Hide" : "Show" }}
          </button>
        </div>
      </div>

      <label class="si-keep" for="station-keep">
        <Checkbox v-model="keep" input-id="station-keep" binary />
        <span>
          <b>Keep this device signed in</b>
          <small class="ls-hint">Up to 30 days, or until an administrator disables the station.</small>
        </span>
      </label>

      <Button
        type="submit"
        class="ls-submit si-submit"
        label="Sign in"
        :loading="loading"
        :disabled="waitLeft > 0"
      />

      <p v-if="errorText" class="ls-error" role="alert" data-signin="error">
        <i class="pi pi-exclamation-circle" aria-hidden="true" />
        <span>{{ errorText }}</span>
      </p>
    </form>

    <template v-if="step === 'form' || step === 'not-used'" #footer>
      <p v-if="admin.isAuthenticated" class="si-foot">
        Printing needs a station account. Stations are created in
        <RouterLink class="ls-link" :to="{ path: '/admin', hash: '#stations' }">Admin, Stations</RouterLink>.
      </p>
      <p v-else class="si-foot">
        Administrator? <RouterLink class="ls-link" to="/admin/login">Admin sign-in</RouterLink>
      </p>
    </template>
  </LoginShell>
</template>

<style scoped>
.si-form {
  display: block;
}
.ls-field:first-child {
  margin-top: 0;
}

/* Gloves: 56px fields with 18px text (Must 15). */
.si-input {
  display: block;
  width: 100%;
  height: 56px;
  padding-inline: 14px;
  border-radius: 12px;
  font-size: 18px;
}
.si-pass {
  position: relative;
}
.si-input--pass {
  padding-right: 100px;
}
.si-show {
  position: absolute;
  top: 50%;
  right: 6px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 44px;
  padding: 0 12px;
  border: 0;
  border-radius: 9px;
  background: none;
  color: var(--tds-accent-ink);
  font: inherit;
  font-weight: 600;
  transform: translateY(-50%);
  cursor: pointer;
  touch-action: manipulation;
}
.si-show:hover {
  background: var(--admin-accent-tint);
}
.si-show:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}

/* The whole row is the target: the box is 26px, the row at least 48px. */
.si-keep {
  --p-checkbox-width: 26px;
  --p-checkbox-height: 26px;
  --p-checkbox-icon-size: 15px;
  --p-checkbox-border-radius: 7px;
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr);
  column-gap: 12px;
  align-items: start;
  min-height: 48px;
  margin: 16px 0 18px;
  cursor: pointer;
  touch-action: manipulation;
}
.si-keep b {
  display: block;
  font-weight: 500;
}

.si-submit {
  height: 60px;
  border-radius: 14px;
  font-size: 1.12em;
}

.si-checking {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  min-height: 56px;
  color: var(--tds-ink-2);
}

.si-unused {
  display: grid;
  gap: 18px;
}
.si-back {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 56px;
  border-radius: 14px;
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
  font-weight: 600;
  text-decoration: none;
  touch-action: manipulation;
}
.si-back:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}

.si-foot {
  margin: 0;
}
/* A finger-sized target without stretching the line when it wraps. */
.si-foot .ls-link {
  padding: 12px 2px;
}
</style>
