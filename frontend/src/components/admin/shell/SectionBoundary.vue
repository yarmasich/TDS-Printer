<script setup lang="ts">
/**
 * Keeps a section that throws from taking the shell down with it. Only the
 * sections render inside this component, so an error seen here is theirs.
 *
 * A section that throws while it is being set up or drawn has nothing usable
 * on screen: that is reported as a crash, and the shell shows an error with a
 * way to try again in its place. Everything else (a click handler, a watcher,
 * a failed request) leaves the section standing and is left to Vue's normal
 * handling.
 */
import { onErrorCaptured } from "vue";

const emit = defineEmits<{ crash: [error: unknown] }>();

/** Vue names the phase in development and gives its error code in production
 *  (0 = setup function, 1 = render function). */
const FATAL_PHASE = /^(?:setup|render) function$|#runtime-[01]$/;

onErrorCaptured((error, _instance, info) => {
  if (!FATAL_PHASE.test(info)) return;
  emit("crash", error);
  return false;
});
</script>

<template>
  <slot />
</template>
