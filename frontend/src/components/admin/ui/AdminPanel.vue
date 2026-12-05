<script setup lang="ts">
/**
 * A glass panel: the surface every block of section content sits on.
 * `flush` drops the body padding so a table or list can run edge to edge;
 * anything else placed in a flush panel (an empty state, a skeleton, an
 * error) reads `--admin-panel-inset` to line up with the table's cells, and
 * a `LoadError` also takes `--admin-panel-gap` as its room above and below.
 */
import { useId } from "vue";

withDefaults(
  defineProps<{
    /** The panel heading, an <h2>. */
    title?: string;
    /** A short note set beside the title. */
    description?: string;
    /** No body padding: for tables and lists. */
    flush?: boolean;
    /** `warn` and `danger` mark a panel that reports a problem. */
    tone?: "default" | "warn" | "danger";
  }>(),
  { tone: "default" },
);

defineSlots<{
  /** Right side of the header: a link or small buttons. */
  actions?(): unknown;
  default?(): unknown;
  footer?(): unknown;
}>();

const titleId = useId();
</script>

<template>
  <section
    class="admin-panel"
    :class="{ 'admin-panel--flush': flush }"
    :data-tone="tone"
    :aria-labelledby="title ? titleId : undefined"
  >
    <header v-if="title || description || $slots.actions" class="panel-head">
      <h2 v-if="title" :id="titleId" class="panel-title">{{ title }}</h2>
      <p v-if="description" class="panel-description">{{ description }}</p>
      <div v-if="$slots.actions" class="panel-actions">
        <slot name="actions" />
      </div>
    </header>
    <div class="panel-body">
      <slot />
    </div>
    <footer v-if="$slots.footer" class="panel-footer">
      <slot name="footer" />
    </footer>
  </section>
</template>

<style scoped>
.admin-panel {
  --admin-panel-inset: 0px;
  --admin-panel-gap: 0px;
  --panel-ring: transparent;
  min-width: 0;
  padding: 18px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: var(--admin-radius-panel);
  background: var(--tds-glass);
  box-shadow:
    inset 0 1px 0 var(--tds-glass-shine),
    inset 0 0 0 1px var(--panel-ring),
    var(--tds-glass-shadow);
  color: var(--tds-ink);
}

/* A problem panel is ringed in its state colour and carries a trace of the
   tint; it stays glass, so the text contrast is the panel's own. */
.admin-panel[data-tone="warn"] {
  --panel-ring: color-mix(in srgb, var(--tds-warn-edge) 70%, transparent);
  background-image: linear-gradient(color-mix(in srgb, var(--tds-warn-soft) 22%, transparent) 0 0);
}
.admin-panel[data-tone="danger"] {
  --panel-ring: color-mix(in srgb, var(--tds-danger-edge) 70%, transparent);
  background-image: linear-gradient(color-mix(in srgb, var(--tds-danger-soft) 22%, transparent) 0 0);
}

.panel-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  margin-bottom: 12px;
}
.panel-title {
  margin: 0;
  font: 600 17px/1.2 var(--admin-font);
}
.panel-description {
  min-width: 0;
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
.panel-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  font-size: 14px;
}

.panel-body {
  min-width: 0;
}

.panel-footer {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--tds-glass-edge);
}

/* Flush: the body runs to the edge, so a row's hover tint has to be clipped
   to the rounded corners. `clip` rather than `hidden` where it exists: it
   does not make the panel a scroll container, so a sticky table header
   inside keeps working. */
.admin-panel--flush {
  --admin-panel-inset: 18px;
  --admin-panel-gap: 8px 10px;
  padding: 6px 0 4px;
  overflow: hidden;
  overflow: clip;
}
.admin-panel--flush .panel-head {
  margin-bottom: 4px;
  padding: 10px 18px 0;
}
.admin-panel--flush .panel-footer {
  margin-top: 0;
  padding: 12px 18px 10px;
}
</style>
