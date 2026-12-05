/**
 * Badge capture for the badge step. A badge reader is a keyboard wedge: it
 * types the code and presses Enter. While the step is open, one document-level
 * keydown listener (capture phase) takes those keys wherever the focus is:
 * printable keys go into the code, Backspace edits it, Enter submits, Escape
 * closes (useRfidPrint refuses while busy). Handled keys are kept from the
 * focused element so nothing is typed twice. Keys with Ctrl, Cmd or Alt, and
 * keys like Tab, pass through. Keys that arrive while the badge is being
 * checked are dropped: a fresh scan is needed after a refusal.
 *
 * The code lives only in useRfidPrint's `code` ref; nothing here stores it.
 */
import { watch, type Ref } from 'vue';

export interface BadgeFlow {
  open: Ref<boolean>;
  code: Ref<string>;
  busy: Readonly<Ref<boolean>>;
  submit(): unknown;
  close(): void;
}

type KeyTarget = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

export function useBadgeCapture(flow: BadgeFlow, deps: { doc?: KeyTarget | null } = {}) {
  const doc: KeyTarget | null = deps.doc !== undefined ? deps.doc : (typeof document === 'undefined' ? null : document);
  let attached = false;

  function onKey(raw: Event) {
    const event = raw as KeyboardEvent;
    if (!flow.open.value || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const key = event.key;
    const handled = key === 'Enter' || key === 'Escape' || key === 'Backspace' || (typeof key === 'string' && key.length === 1);
    if (!handled) return;
    event.preventDefault();
    event.stopPropagation();
    if (key === 'Escape') { flow.close(); return; }
    if (flow.busy.value) return;
    if (key === 'Enter') void flow.submit();
    else if (key === 'Backspace') flow.code.value = flow.code.value.slice(0, -1);
    else flow.code.value += key;
  }

  function attach() {
    if (attached || !doc) return;
    doc.addEventListener('keydown', onKey, { capture: true });
    attached = true;
  }
  function detach() {
    if (!attached || !doc) return;
    doc.removeEventListener('keydown', onKey, { capture: true });
    attached = false;
  }

  const stopWatch = watch(flow.open, (open) => (open ? attach() : detach()), { immediate: true, flush: 'sync' });

  function stop() {
    stopWatch();
    detach();
  }

  return { stop };
}
