<script setup lang="ts">
/**
 * What to hand the developer of an app that will hold a legacy key: where to
 * send it, every route it is accepted on and a request to paste into a
 * terminal. The example reads the key from an environment variable, so this
 * panel can stay on screen and never shows one.
 */
import { computed, onBeforeUnmount, ref, useId, useTemplateRef } from "vue";
import Button from "primevue/button";
import { apiUrl } from "@/api/client";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import { KEY_VARIABLE, LEGACY_ENDPOINTS, absoluteUrl, curlExample, type ExampleDiscipline } from "@/data/apiKeyReference";

const props = defineProps<{
  /** How many printers there are; 0 while that is not known. */
  printerCount: number;
  /** A real discipline to print in the example; `null` when none is known. */
  discipline: ExampleDiscipline | null;
}>();

// `apiUrl` gives a path when the API is on this origin: make it absolute.
const host = computed(() => absoluteUrl(apiUrl(""), window.location.origin));
const printUrl = computed(() => absoluteUrl(apiUrl("/api/v1/print"), window.location.origin));
const example = computed(() => curlExample(printUrl.value, props.discipline));
const variable = KEY_VARIABLE.replace(/^\$/, "");

const routesId = useId();
const exampleId = useId();

const code = useTemplateRef<HTMLElement>("code");
const copyState = ref<"idle" | "copied" | "failed">("idle");
let copyTimer: ReturnType<typeof setTimeout> | undefined;

/** The async clipboard API exists only in a secure context, and this app is
 *  often served over plain http on a LAN: fall back to copying a selection. */
function copySelection(element: HTMLElement | null): boolean {
  const selection = window.getSelection();
  if (!element || !selection) return false;
  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    selection.removeAllRanges();
  }
}

async function copyExample() {
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(example.value);
      copied = true;
    }
  } catch {
    // Permission denied or the document lost focus: try the selection.
  }
  if (!copied) copied = copySelection(code.value);
  copyState.value = copied ? "copied" : "failed";
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => (copyState.value = "idle"), copied ? 4000 : 8000);
}

onBeforeUnmount(() => clearTimeout(copyTimer));
</script>

<template>
  <AdminPanel title="Using a legacy key" description="What the developer of the app needs">
    <div class="reference-box">
      <div class="reference">
        <section class="reference__col" :aria-labelledby="routesId">
          <p class="reference__lead">
            The app sends every request to <code class="reference__code reference__code--long">{{ host }}</code> with its key in the
            <code class="reference__code">X-API-Key</code> header. A legacy key is not tied to a project: it prints any
            discipline that has a template, on
            <EntityLink section="printers">{{ printerCount ? `any of the ${printerCount} printers` : "any printer" }}</EntityLink>.
          </p>
          <h3 :id="routesId" class="reference__title">What a key can call</h3>
          <ul class="reference__routes" role="list">
            <li v-for="endpoint in LEGACY_ENDPOINTS" :key="endpoint.path" class="reference__route">
              <code class="reference__path"><span class="reference__method">{{ endpoint.method }}</span> {{ endpoint.path }}</code>
              <span class="reference__does">{{ endpoint.does }}.</span>
            </li>
          </ul>
        </section>

        <section class="reference__col" :aria-labelledby="exampleId">
          <div class="reference__bar">
            <h3 :id="exampleId" class="reference__title">Example request</h3>
            <Button
              :label="copyState === 'copied' ? 'Copied' : 'Copy example'"
              :icon="copyState === 'copied' ? 'pi pi-check' : 'pi pi-copy'"
              severity="secondary"
              size="small"
              @click="copyExample"
            />
          </div>
          <!-- Focusable: on a phone the longest lines scroll sideways, and a keyboard has to be able to follow. -->
          <pre ref="code" class="reference__example" tabindex="0" role="region" :aria-labelledby="exampleId">{{ example }}</pre>
          <!-- Always in the DOM so the result is announced when it appears. -->
          <p class="reference__result" role="status" :data-state="copyState">
            <template v-if="copyState === 'copied'">Copied to the clipboard.</template>
            <template v-else-if="copyState === 'failed'">Could not copy. Select the command above and copy it yourself.</template>
          </p>
          <p v-if="discipline" class="reference__note">
            Prints cable 1.1 of
            <EntityLink class="reference__first" section="projects" :id="discipline.id">{{ discipline.name }}</EntityLink>
            ({{ discipline.project }} › {{ discipline.hall }}) on
            <EntityLink class="reference__second" section="printers" :id="discipline.printerId">{{ discipline.printer }}</EntityLink>,
            the default printer of its template. Add a <code class="reference__code">"printer_id"</code> field with a
            printer’s name to print somewhere else. The key is read from the
            <code class="reference__code">{{ variable }}</code> variable, so set that first.
          </p>
          <p v-else class="reference__note">
            Replace PROJECT and DISCIPLINE with a discipline that has a template; they are listed under
            <EntityLink section="projects">Projects</EntityLink>. The key is read from the
            <code class="reference__code">{{ variable }}</code> variable, so set that first.
          </p>
        </section>
      </div>
    </div>

    <template #footer>
      <p class="reference__foot">
        Prints made with a key are in
        <EntityLink section="history">Print history</EntityLink>: cable labels under
        <code class="reference__code">api:&lt;name&gt;</code> and QR labels under the key’s name alone.
      </p>
    </template>
  </AdminPanel>
</template>

<style scoped>
/* The columns answer to the panel's own width, so the box is the container
   and the grid inside it is what changes. */
.reference-box {
  container-type: inline-size;
}
.reference {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 20px 32px;
}
/* `relative` for the copy result, which is positioned out of the flow while
   it has nothing to show. */
.reference__col {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.reference__lead,
.reference__note,
.reference__foot {
  margin: 0;
  color: var(--tds-ink-2);
}
.reference__lead {
  max-width: 62ch;
}
.reference__note {
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
.reference__title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.reference__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}

/* Literal text a developer types: the only monospace on the page. */
.reference__code,
.reference__path,
.reference__example {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
/* A header or field name stays in one piece (a hyphen would otherwise let
   "X-API-Key" break in two); only the address may break, and only when it
   does not fit. */
.reference__code {
  padding: 1px 4px;
  border-radius: 6px;
  background: var(--admin-hover);
  color: var(--tds-ink);
  font-size: 0.87em;
  white-space: nowrap;
}
.reference__code--long {
  white-space: normal;
  overflow-wrap: anywhere;
}

.reference__routes {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}
.reference__route {
  display: grid;
  gap: 1px;
  padding: 8px 0;
  border-top: 1px solid var(--tds-glass-edge);
}
.reference__route:first-child {
  border-top: 0;
  padding-top: 2px;
}
.reference__path {
  font-size: 13px;
  font-weight: 500;
  color: var(--tds-ink);
  overflow-wrap: anywhere;
}
.reference__method {
  display: inline-block;
  min-width: 2.9em;
  color: var(--tds-ink-3);
}
.reference__does {
  font-size: 13.5px;
  color: var(--tds-ink-3);
}

.reference__example {
  margin: 0;
  padding: 12px 14px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 12px;
  background: var(--tds-glass-sunken);
  color: var(--tds-ink);
  font-size: 13px;
  line-height: 1.6;
  /* One field per line keeps every line short; the one that is still too
     long for a phone (the address) scrolls inside the block instead of
     breaking in the middle of a word. */
  white-space: pre;
  overflow-x: auto;
}
.reference__example:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}

/* The discipline and its printer are two links in one wrapping sentence. On
   a touch screen EntityLink centres a 44px tap area on a link's text, and
   on a phone the second link can land right under the first. So each grows
   away from the other: the first upwards (the note stands that much further
   from the command above it), the second downwards over the rest of the
   sentence. */
@media (pointer: coarse) {
  .reference__note {
    margin-top: 16px;
  }
  a.reference__first::after {
    top: auto;
    bottom: -1px;
    transform: none;
  }
  a.reference__second::after {
    top: -1px;
    transform: none;
  }
}

/* A success is shown by the button itself ("Copied"), so its sentence is for
   screen readers only; a failure needs the sentence on screen too. */
.reference__result {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.reference__result[data-state="failed"] {
  position: static;
  width: auto;
  height: auto;
  overflow: visible;
  clip-path: none;
  white-space: normal;
  color: var(--tds-danger);
  font-size: 13.5px;
  font-weight: 500;
}

@container (min-width: 860px) {
  .reference {
    grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
  }
}
</style>
