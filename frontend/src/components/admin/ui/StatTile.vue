<script setup lang="ts">
/**
 * One headline number. A plain block by default; a button when it has
 * somewhere to go (`to`) or something to do (a `click` listener), and a
 * toggle button when `pressed` is given (tiles that filter the list below).
 */
import { computed, getCurrentInstance } from "vue";
import type { AdminTarget } from "@/data/adminNav";
import { useAdminNav } from "@/stores/adminNav";

const props = withDefaults(
  defineProps<{
    label: string;
    /** A number is grouped ("4,210"); text is shown as given ("1.94", "—"). */
    value: string | number;
    /** Set small after the value: "of 13", "million". */
    unit?: string;
    /** PrimeIcons classes, e.g. `pi pi-print`. */
    icon?: string;
    tone?: "default" | "attention" | "danger" | "ok";
    /** Where a click goes. Makes the tile a button. */
    to?: AdminTarget;
    /** Present (true or false) on a tile that works as a filter toggle. */
    pressed?: boolean;
  }>(),
  // `undefined`, not Vue's implicit `false`: an absent prop means "not a toggle".
  { tone: "default", pressed: undefined },
);

const emit = defineEmits<{ click: [event: MouseEvent] }>();

defineSlots<{
  /** The hint line under the value. */
  default?(): unknown;
}>();

const nav = useAdminNav();
const instance = getCurrentInstance();

/** Read at render time: a declared emit's listener is not a prop or an attr. */
function isButton(): boolean {
  return props.to !== undefined || typeof instance?.vnode.props?.onClick === "function";
}

const shownValue = computed(() =>
  typeof props.value === "number" ? props.value.toLocaleString("en-US") : props.value,
);

function activate(event: MouseEvent) {
  emit("click", event);
  if (props.to) void nav.go(props.to);
}
</script>

<template>
  <component
    :is="isButton() ? 'button' : 'div'"
    class="stat-tile"
    :class="{ 'stat-tile--button': isButton() }"
    :type="isButton() ? 'button' : undefined"
    :aria-pressed="isButton() && pressed !== undefined ? pressed : undefined"
    :data-tone="tone"
    @click="isButton() && activate($event)"
  >
    <span class="tile-label">
      <i v-if="icon" :class="icon" aria-hidden="true" />
      {{ label }}
    </span>
    <span class="tile-value">
      <span class="tile-number">{{ shownValue }}</span><small v-if="unit" class="tile-unit">{{ unit }}</small>
    </span>
    <span v-if="$slots.default" class="tile-hint">
      <slot />
    </span>
  </component>
</template>

<style scoped>
.stat-tile {
  --tile-ring: transparent;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 16px 18px 15px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: var(--admin-radius-panel);
  background: var(--tds-glass);
  box-shadow:
    inset 0 1px 0 var(--tds-glass-shine),
    inset 0 0 0 1px var(--tile-ring),
    var(--tds-glass-shadow);
  color: var(--tds-ink);
  font: inherit;
  text-align: left;
}

.tile-label {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-weight: 500;
  color: var(--tds-ink-2);
}
.tile-label i {
  flex: none;
  font-size: 14px;
  color: var(--tds-ink-3);
}

.tile-value {
  margin-top: 8px;
  /* 40px at desktop widths, stepping down so "1.94 million" still fits a
     two-across tile on a phone. */
  font: 600 clamp(30px, 14px + 2.2vw, 40px) / 1.05 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.005em;
  overflow-wrap: break-word;
}
/* The gap belongs to the number, so a unit that wraps starts flush left. */
.tile-number {
  margin-right: 4px;
}
/* One unbreakable piece: a unit that does not fit beside the value moves to
   the next line whole instead of splitting mid-word. */
.tile-unit {
  display: inline-block;
  font: 500 18px/1 var(--admin-font-display);
  color: var(--tds-ink-3);
}

.tile-hint {
  margin-top: 4px;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}

/* Orange is "needs you"; it is a ring, never a fill, so the number stays the
   loudest thing on the tile. */
.stat-tile[data-tone="attention"] {
  --tile-ring: color-mix(in srgb, var(--tds-selected) 45%, transparent);
}
.stat-tile[data-tone="attention"] .tile-label i {
  color: var(--tds-selected);
}
.stat-tile[data-tone="danger"] {
  --tile-ring: color-mix(in srgb, var(--tds-danger-edge) 75%, transparent);
}
.stat-tile[data-tone="danger"] .tile-label i {
  color: var(--tds-danger);
}
.stat-tile[data-tone="ok"] .tile-label i {
  color: var(--tds-ok);
}

.stat-tile--button {
  cursor: pointer;
  transition: border-color 0.15s, box-shadow 0.15s;
}
/* The tint is an image over the glass, so the fill keeps its own alpha. */
.stat-tile--button:hover {
  background-image: linear-gradient(var(--admin-hover) 0 0);
}
.stat-tile--button:active {
  background-image: linear-gradient(var(--admin-press) 0 0);
}
.stat-tile--button:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.stat-tile[aria-pressed="true"] {
  --tile-ring: var(--tds-accent);
  border-color: var(--tds-accent);
  background-color: var(--tds-glass-strong);
}

@media (prefers-reduced-motion: reduce) {
  .stat-tile--button {
    transition: none;
  }
}
</style>
