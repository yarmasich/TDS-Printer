<script setup lang="ts">
/**
 * The light table the label lies on. Opaque and the same in both themes
 * (`--tds-stage-*` never flip): what is on it is paper, and it has to look
 * the way it will come out of the printer.
 *
 * Three states: the preview that can be sent; the last preview, dimmed,
 * after the form changed (it is never sendable, the page decides that); and
 * no preview yet, where an outline shows the label's proportions for the
 * chosen roll and length.
 */
import { computed } from "vue";
import { qrLabelShape } from "@/data/qrWorkspace";

const props = defineProps<{
  /** Object URL of the preview of exactly what the form holds. */
  image: string;
  /** Object URL of the previous preview, kept on screen after an edit. */
  staleImage: string;
  media: string;
  /** As the field holds it: a number, or text while it is being typed. */
  length: unknown;
  /** A preview is being rendered. */
  busy: boolean;
}>();

/** The preview has been drawn and has its real size: the moment to scroll to it. */
const emit = defineEmits<{ shown: [] }>();

const shape = computed(() => qrLabelShape(props.media, props.length));
const state = computed(() => (props.image ? "current" : props.staleImage ? "stale" : "blank"));
</script>

<template>
  <figure class="qr-plate" :data-state="state" :aria-busy="busy">
    <div class="qr-plate__stage">
      <img v-if="image" class="qr-plate__label" :src="image" alt="QR label preview" @load="emit('shown')" />
      <template v-else-if="staleImage">
        <img class="qr-plate__label qr-plate__label--stale" :src="staleImage" alt="" />
        <p class="qr-plate__flag">
          <i :class="busy ? 'pi pi-spinner pi-spin' : 'pi pi-refresh'" aria-hidden="true" />
          {{ busy ? "Rendering the new preview…" : "The label changed. Preview it again." }}
        </p>
      </template>
      <div v-else class="qr-plate__blank" :style="{ '--ratio': shape.ratio }">
        <i :class="busy ? 'pi pi-spinner pi-spin' : 'pi pi-qrcode'" aria-hidden="true" />
        <span>{{ busy ? "Rendering the preview…" : "No preview yet" }}</span>
      </div>
    </div>
    <figcaption class="qr-plate__caption">
      <template v-if="state === 'current'">{{ media }} · {{ length }} mm long · cut after label</template>
      <template v-else-if="state === 'stale'">Outdated preview: it shows the label before your last change</template>
      <template v-else-if="shape.lengthMm !== null">
        Outline of a {{ shape.widthMm }} mm roll, {{ shape.lengthMm }} mm long
      </template>
      <template v-else>Set a label length from 30 to 200 mm</template>
    </figcaption>
  </figure>
</template>

<style scoped>
.qr-plate {
  /* The label may use this much height before it is scaled down further. */
  --plate-max: min(560px, max(260px, 100vh - 440px));
  margin: 0;
  padding: 16px;
  border: 1px solid var(--tds-stage-edge);
  border-radius: 12px;
  background: var(--tds-stage-muted);
  color: var(--tds-stage-ink);
}

.qr-plate__stage {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 260px;
}

.qr-plate__label {
  display: block;
  width: auto;
  max-width: 100%;
  max-height: var(--plate-max);
  margin: auto;
  image-rendering: pixelated;
  /* Paper on the table: a hairline and a soft shadow, in the stage's own ink. */
  outline: 1px solid var(--tds-stage-edge-strong);
  box-shadow: 0 10px 24px -14px color-mix(in srgb, var(--tds-stage-ink) 55%, transparent);
}
.qr-plate__label--stale {
  opacity: 0.28;
}
/* Over the dimmed label, on an opaque chip of the stage's own white. */
.qr-plate__flag {
  position: absolute;
  top: 50%;
  left: 50%;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100% - 16px);
  margin: 0;
  padding: 8px 12px;
  border: 1px solid var(--tds-stage-edge-strong);
  border-radius: 10px;
  background: var(--tds-stage-sheet);
  color: var(--tds-stage-ink);
  font-size: 14px;
  font-weight: 600;
  text-align: left;
  transform: translate(-50%, -50%);
}

/* The label that would print, as a dashed outline in its real proportions. */
.qr-plate__blank {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: min(100%, calc(min(var(--plate-max), 320px) * var(--ratio)));
  aspect-ratio: var(--ratio);
  padding: 8px;
  border: 1.5px dashed var(--tds-stage-accent);
  border-radius: 4px;
  background: var(--tds-stage-sheet);
  color: var(--tds-stage-ink-2);
  font-size: 14px;
  text-align: center;
}
.qr-plate__blank i {
  font-size: 26px;
  color: var(--tds-stage-ink-3);
}

.qr-plate__caption {
  margin-top: 12px;
  color: var(--tds-stage-ink-2);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

@media (max-width: 640px) {
  .qr-plate {
    padding: 12px;
  }
  .qr-plate__stage {
    min-height: 200px;
  }
}
</style>
