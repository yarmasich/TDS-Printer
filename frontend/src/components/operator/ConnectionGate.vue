<script setup lang="ts">
/**
 * "Can't reach the print server": what a device sees when the server gives no
 * answer on a cold load. Not a sign-in problem, so never the sign-in form and
 * never kiosk setup. It retries `useStationAuth().restore()` every 5 s, at
 * once on Try now, when the network comes back (`online`) and when the tab is
 * shown again, and emits `recovered` the first time the server answers (a 401
 * included: then the form is the right next step). The loop's decisions are
 * createRetry() in data/signIn.ts.
 */
import { onBeforeUnmount, onMounted, reactive, useTemplateRef } from "vue";
import Button from "primevue/button";
import LoginShell from "@/components/operator/LoginShell.vue";
import { createRetry, gateLine, RETRY_SECONDS, type RetryState } from "@/data/signIn";
import { useStationAuth } from "@/stores/stationAuth";

const emit = defineEmits<{ recovered: [] }>();

const auth = useStationAuth();
const state = reactive<RetryState>({ seconds: RETRY_SECONDS, trying: false, done: false });
let told = false;

const retry = createRetry(
  async () => {
    await auth.restore();
    return auth.reachable === true;
  },
  {
    hidden: () => document.visibilityState === "hidden",
    onChange: (next) => {
      Object.assign(state, next);
      if (next.done && !told) {
        told = true;
        emit("recovered");
      }
    },
  },
);

const tryNow = () => void retry.tryNow();
const onVisible = () => {
  if (document.visibilityState === "visible") tryNow();
};

const tryButton = useTemplateRef<{ $el: HTMLElement }>("tryButton");
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  timer = setInterval(() => retry.tick(), 1000);
  window.addEventListener("online", tryNow);
  document.addEventListener("visibilitychange", onVisible);
  // Enter on a keyboard or scanner tries again; nothing else here takes input.
  const active = document.activeElement;
  if (!active || active === document.body) tryButton.value?.$el?.focus();
});
onBeforeUnmount(() => {
  retry.stop();
  clearInterval(timer);
  window.removeEventListener("online", tryNow);
  document.removeEventListener("visibilitychange", onVisible);
});
</script>

<template>
  <LoginShell title="Can't reach the print server">
    <div class="gate" data-gate="connection">
      <p class="gate__line">
        <i class="pi pi-sync" :class="{ 'gate__spin': state.trying }" aria-hidden="true" />
        <span>{{ gateLine(state) }}</span>
      </p>
      <Button
        ref="tryButton"
        type="button"
        class="ls-submit gate__try"
        label="Try now"
        :loading="state.trying"
        :disabled="state.trying"
        @click="tryNow"
      />
    </div>
  </LoginShell>
</template>

<style scoped>
.gate {
  display: grid;
  gap: 18px;
}
.gate__line {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  color: var(--tds-ink-2);
  font-variant-numeric: tabular-nums;
}
.gate__line .pi {
  color: var(--tds-ink-3);
}
.gate__try {
  min-height: 56px;
  border-radius: 14px;
  font-size: 1.06em;
}
.gate__spin {
  animation: gate-spin 1.1s linear infinite;
}
@keyframes gate-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .gate__spin {
    animation: none;
  }
}
</style>
