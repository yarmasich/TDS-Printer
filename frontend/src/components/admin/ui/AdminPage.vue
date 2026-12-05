<script setup lang="ts">
/**
 * The root of every admin section: the page <h1>, its one-line purpose, the
 * header actions and an optional toolbar, then the section's panels.
 * Carries `admin-touch`, so controls anywhere inside are 44px on a touch
 * screen (the rule is global, in style.css).
 */
import { computed, useId } from "vue";

const props = defineProps<{
  /** The page heading. Sentence case. */
  title: string;
  /** One line: what this page is for. */
  description?: string;
  /** How many things the page lists, shown beside the title. */
  count?: number | string;
}>();

defineSlots<{
  /** Header buttons: secondary actions first, the one primary action last. */
  actions?(): unknown;
  /** Search and filters for the list below. */
  toolbar?(): unknown;
  default?(): unknown;
}>();

const titleId = useId();
const shownCount = computed(() =>
  typeof props.count === "number" ? props.count.toLocaleString("en-US") : props.count,
);
</script>

<template>
  <section class="admin-page admin-touch" :aria-labelledby="titleId">
    <header class="page-head">
      <div class="page-head__text">
        <h1 :id="titleId" class="page-title">
          {{ title }}
          <span v-if="shownCount !== undefined && shownCount !== ''" class="page-count">{{ shownCount }}</span>
        </h1>
        <p v-if="description" class="page-description">{{ description }}</p>
      </div>
      <div v-if="$slots.actions" class="page-actions">
        <slot name="actions" />
      </div>
    </header>
    <div v-if="$slots.toolbar" class="page-toolbar">
      <slot name="toolbar" />
    </div>
    <slot />
  </section>
</template>

<style scoped>
.admin-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  max-width: var(--admin-page-max, 1840px);
  padding: 4px 4px 32px;
  color: var(--tds-ink);
}

.page-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px 16px;
  padding: 6px 4px 0;
}
.page-head__text {
  flex: 1 1 18rem;
  min-width: 0;
}
.page-title {
  margin: 0;
  font: 600 30px/1.1 var(--admin-font-display);
  letter-spacing: 0.005em;
  overflow-wrap: anywhere;
}
.page-count {
  margin-left: 6px;
  font-weight: 500;
  font-size: 20px;
  font-variant-numeric: tabular-nums;
  color: var(--admin-page-muted);
}
/* The header is on no panel: its background is the backdrop, so its muted
   text uses the page ink (see `--admin-page-muted` in style.css). */
.page-description {
  max-width: 62ch;
  margin: 6px 0 0;
  color: var(--admin-page-muted);
}
.page-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-left: auto;
}

.page-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

@media (max-width: 640px) {
  .page-title {
    font-size: 26px;
  }
  /* Under the title, at full width, so a wrapped button row starts at the
     left edge instead of hanging off the right. */
  .page-actions {
    width: 100%;
    margin-left: 0;
  }
}
</style>
