import type { ConfirmationOptions } from "primevue/confirmationoptions";
// PrimeVue ships this entry without a declaration file. It is the bus
// `useConfirm().require()` emits on (see primevue/confirmationservice); going
// to it directly is what lets `confirmDanger` be a plain function that works
// in an event handler, a store or a `canLeave()` — places where `useConfirm()`
// cannot run because it needs a component's setup context.
// @ts-expect-error TS7016: no types for primevue/confirmationeventbus
import ConfirmationEventBus from "primevue/confirmationeventbus";

const bus = ConfirmationEventBus as {
  emit(type: "confirm", options: ConfirmationOptions): void;
  emit(type: "close"): void;
};

export interface DangerConfirmation {
  /** The question, e.g. "Delete printer?". */
  header: string;
  /** The concrete impact. Line breaks are kept (the admin skin sets `pre-line`). */
  message: string;
  /** Names the action, e.g. "Delete printer" — never just "OK" or "Yes". */
  acceptLabel: string;
  /** Defaults to "Cancel". */
  rejectLabel?: string;
}

export interface ActionConfirmation extends DangerConfirmation {
  /** PrimeIcons classes for the dialog; defaults to a question mark. */
  icon?: string;
}

/** Answers the question that is still open when another one replaces it. */
let dismissOpenQuestion: (() => void) | null = null;

function ask(question: DangerConfirmation, look: { icon: string; danger: boolean }): Promise<boolean> {
  // ConfirmDialog shows one question at a time and tells nobody when a new
  // one takes its place, so the caller of the old one would wait forever.
  dismissOpenQuestion?.();
  return new Promise<boolean>(resolve => {
    let answered = false;
    const answer = (value: boolean) => {
      if (answered) return;
      answered = true;
      if (dismissOpenQuestion === dismiss) dismissOpenQuestion = null;
      resolve(value);
    };
    const dismiss = () => answer(false);
    dismissOpenQuestion = dismiss;
    bus.emit("confirm", {
      header: question.header,
      message: question.message,
      icon: look.icon,
      defaultFocus: "reject",
      acceptProps: { label: question.acceptLabel, ...(look.danger ? { severity: "danger" } : {}) },
      rejectProps: { label: question.rejectLabel ?? "Cancel", severity: "secondary", outlined: true },
      accept: () => answer(true),
      reject: () => answer(false),
      onHide: () => answer(false),
    });
  });
}

/**
 * Asks before a destructive action on the app's single `<ConfirmDialog>`
 * (mounted in App.vue). Resolves `true` only when the danger button was
 * pressed; Cancel, Escape, the close button and being replaced by another
 * question all resolve `false`. Focus starts on Cancel, so Enter is safe.
 */
export function confirmDanger(question: DangerConfirmation): Promise<boolean> {
  return ask(question, { icon: "pi pi-exclamation-triangle", danger: true });
}

/**
 * The same question for an action that has consequences but can be taken
 * back or loses nothing: a test print, disabling a key or a station. The
 * button is the ordinary primary one; red stays for what cannot be undone.
 * Resolves and focuses exactly like `confirmDanger`.
 */
export function confirmAction(question: ActionConfirmation): Promise<boolean> {
  return ask(question, { icon: question.icon ?? "pi pi-question-circle", danger: false });
}

/**
 * Closes a question that is still open, answering it "no"; does nothing when
 * none is. The dialog is teleported to <body>, so `<KeepAlive>` does not hide
 * it with the page that asked: the shell (pages/Admin.vue) therefore calls
 * this on every accepted section change and when the admin is left, and no
 * section has to. A section may still call it to withdraw its own question
 * earlier, e.g. when an inner view closes.
 */
export function dismissConfirm(): void {
  if (!dismissOpenQuestion) return;
  dismissOpenQuestion();
  bus.emit("close");
}
