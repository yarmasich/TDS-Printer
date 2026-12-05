<script setup lang="ts">
/**
 * The printer wall: every printer as a strip of label tape with its status
 * LED, grouped by what it prints. A chip is a link to that printer.
 *
 * What a chip says is decided in data/adminOverview.ts (`printerWall`): the
 * state is the pill Print and Kiosk show, the second phrase comes from the
 * printer's usage. This file only draws it.
 */
import { useId } from "vue";
import Button from "primevue/button";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import type { WallGroup } from "@/data/adminOverview";
import { keepPhrases } from "@/data/printerStatus";
import { useAdminNav } from "@/stores/adminNav";
import SkeletonBar from "./SkeletonBar.vue";

defineProps<{
  groups: WallGroup[];
  /**
   * `ready` there are printers to show · `loading` the list is on its way ·
   * `empty` it loaded and holds none · `failed` it could not be read.
   */
  state: "ready" | "loading" | "empty" | "failed";
  /** When the connections were last checked, in words. */
  note?: string;
}>();

const emit = defineEmits<{ retry: [] }>();

const nav = useAdminNav();
const id = useId();

/** The usage phrase stands on its own in the chip, so it starts a sentence. */
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
</script>

<template>
  <AdminPanel title="Printers" :description="state === 'ready' ? note : undefined">
    <template #actions><EntityLink section="printers">Open Printers</EntityLink></template>

    <template v-if="state === 'ready'">
      <section v-for="group in groups" :key="group.key" class="wall-group" :aria-labelledby="`${id}-${group.key}`">
        <h3 :id="`${id}-${group.key}`" class="wall-label">{{ group.title }}</h3>
        <ul class="wall" role="list">
          <li v-for="printer in group.printers" :key="printer.id" class="wall__cell">
            <EntityLink
              class="tape"
              section="printers"
              :id="printer.id"
              :data-led="printer.led"
              :data-gap="printer.gap ? '' : undefined"
              :title="printer.title || undefined"
            >
              <!-- The state is written out beside it, so the LED itself is decoration here. -->
              <span class="tape__led" aria-hidden="true">
                <StatusLed :tone="printer.led" :label="printer.state" :pulse="printer.pulse" />
              </span>
              <span class="tape__text">
                <span class="tape__name">{{ printer.name }}</span>
                <span class="tape__meta">
                  <span class="tape__state">{{ keepPhrases(printer.state) }}</span>
                  <span v-if="printer.detail" class="tape__usage">{{ sentence(printer.detail) }}</span>
                </span>
              </span>
            </EntityLink>
          </li>
        </ul>
      </section>
    </template>

    <div v-else-if="state === 'loading'" class="wall-loading" role="status">
      <span class="visually-hidden">Loading printers…</span>
      <!-- The shape of what is coming, group label included, so the wall does not jump. -->
      <div class="wall-label wall-label--bone" aria-hidden="true"><SkeletonBar width="84px" height="10px" /></div>
      <div class="wall" aria-hidden="true">
        <span v-for="n in 6" :key="n" class="tape tape--bone">
          <SkeletonBar round width="10px" height="10px" />
          <span class="tape__text tape__text--bone">
            <SkeletonBar :width="n % 2 ? '68%' : '54%'" height="12px" />
            <SkeletonBar :width="n % 3 ? '42%' : '58%'" height="9px" />
          </span>
        </span>
      </div>
    </div>

    <EmptyState
      v-else-if="state === 'empty'"
      icon="pi pi-print"
      title="No printers yet"
      text="Add the first printer, then give it a template so Print and Kiosk can use it."
    >
      <template #actions>
        <Button label="Add printer" icon="pi pi-plus" @click="nav.go({ section: 'printers', action: 'create' })" />
      </template>
    </EmptyState>

    <LoadError v-else message="The printer list could not be loaded." @retry="emit('retry')" />
  </AdminPanel>
</template>

<style scoped>
.wall-group + .wall-group {
  margin-top: 14px;
}
.wall-label {
  margin: 0 2px 8px;
  padding-top: 4px;
  font-size: 13px;
  font-weight: 400;
  line-height: 1.45;
  color: var(--tds-ink-3);
}

.wall-label--bone {
  display: flex;
  align-items: center;
  min-height: calc(13px * 1.45 + 4px);
}

.wall {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(214px, 1fr));
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
/* Chips in one row share its height, whichever of them wraps. */
.wall__cell {
  display: flex;
  min-width: 0;
}

/* A strip of label tape: square at the cut end, round at the other, with the
   printer's state as the coloured edge and the LED. */
.tape {
  --led: var(--tds-led-idle);
  position: relative;
  display: flex;
  flex: 1;
  align-items: center;
  gap: 11px;
  min-width: 0;
  min-height: 56px;
  padding: 8px 12px 8px 14px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 6px 14px 14px 6px;
  background: var(--tds-glass-sunken);
}
/* The chip is an EntityLink. `a.tape` outranks the inline-link look that
   component gives its own root, whichever stylesheet happens to load last. */
a.tape {
  border-radius: 6px 14px 14px 6px;
  color: var(--tds-ink);
  font-weight: 400;
  overflow-wrap: normal;
  transition: border-color 0.15s;
}
.tape::before {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 4px;
  border-radius: 6px 0 0 6px;
  background: var(--led);
  opacity: 0.9;
}
/* EntityLink widens an inline link's tap area on touch screens. A chip is
   56px tall already, and a wider area would reach into its neighbours. */
a.tape::after {
  content: none;
}
a.tape:hover {
  border-color: color-mix(in srgb, var(--led) 42%, var(--tds-glass-edge));
  background-image: linear-gradient(var(--admin-hover) 0 0);
  text-decoration: none;
}
a.tape:active {
  background-image: linear-gradient(var(--admin-press) 0 0);
}

.tape[data-led="ok"] {
  --led: var(--tds-led-ok);
}
.tape[data-led="warn"] {
  --led: var(--tds-led-warn);
}
.tape[data-led="bad"] {
  --led: var(--tds-led-bad);
}

.tape__led {
  display: grid;
  flex: none;
  place-items: center;
}
.tape__text {
  display: block;
  min-width: 0;
}
.tape__name {
  display: block;
  font-size: 14.5px;
  font-weight: 600;
  line-height: 1.2;
  overflow-wrap: break-word;
}
/* Two short phrases, not one joined string: how the printer is, then what
   prints on it. When the chip is too narrow for both, the usage takes the
   next line whole rather than being cut ("No template yet" matters). Neither
   the name nor the state is cut either: a long name, or a state with its
   warnings ("Ready · ribbon low · labels low · maintenance due"), takes a
   second line, since touch has no hover to read the rest. */
.tape__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0 8px;
  min-width: 0;
  margin-top: 2px;
  font-size: 12.5px;
  line-height: 1.45;
  white-space: nowrap;
}
.tape__state {
  flex: 0 1 auto;
  max-width: 100%;
  font-weight: 500;
  color: var(--tds-ink-2);
  white-space: normal;
}
.tape__usage {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--tds-ink-3);
  text-overflow: ellipsis;
}
.tape[data-led="bad"] .tape__state,
.tape[data-led="warn"] .tape__state {
  color: var(--tds-ink);
}
/* The LED is the printer's state; what the setup lacks is said here, in the
   warning ink the Printers list uses for the same "No template yet". */
.tape[data-gap] .tape__usage {
  color: var(--tds-warn);
  font-weight: 500;
}

.tape--bone::before {
  opacity: 0.35;
}
.tape__text--bone {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
}

.wall-loading {
  position: relative;
}
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  a.tape {
    transition: none;
  }
}
</style>
