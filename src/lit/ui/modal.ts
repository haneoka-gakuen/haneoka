import { html, noChange, nothing, render } from "lit";
import { AsyncDirective } from "lit/async-directive.js";
import { directive, PartType, type ElementPart, type PartInfo } from "lit/directive.js";
import "../../styles/components/modal.css";

const scrollLocks = new WeakMap<HTMLElement, { count: number; value: string; priority: string }>();

class ModalDirective extends AsyncDirective {
  private element?: HTMLDialogElement;
  private dismiss?: () => void;
  private previous?: HTMLElement;
  private locked: HTMLElement[] = [];
  private generation = 0;
  constructor(info: PartInfo) {
    super(info);
    if (info.type !== PartType.ELEMENT) throw new Error("modal() requires a dialog element");
  }
  render(onDismiss: () => void) {
    this.dismiss = onDismiss;
    return noChange;
  }
  private cancel = (event: Event) => {
    if (event.target !== this.element) return;
    event.preventDefault();
    this.dismiss?.();
  };
  private backdropClick = (event: MouseEvent) => {
    if (isBackdropClick(event)) this.dismiss?.();
  };
  private listen(element: HTMLDialogElement) {
    element.addEventListener("cancel", this.cancel);
    element.addEventListener("pointerdown", backdropPress);
    element.addEventListener("click", this.backdropClick);
  }
  update(part: ElementPart, [onDismiss]: [() => void]) {
    this.dismiss = onDismiss;
    const element = part.element as HTMLDialogElement;
    if (this.element !== element) {
      this.release();
      this.element = element;
      this.listen(element);
    }
    this.open();
    return noChange;
  }
  private open() {
    const generation = ++this.generation;
    queueMicrotask(() => {
      const element = this.element;
      if (!element?.isConnected || !this.isConnected || generation !== this.generation || element.open) return;
      const previous = element.ownerDocument.activeElement;
      this.previous = previous instanceof HTMLElement ? previous : undefined;
      element.showModal();
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (!/auto|scroll|overlay/u.test(style.overflowY) && parent !== element.ownerDocument.scrollingElement)
          continue;
        const lock = scrollLocks.get(parent);
        if (lock) ++lock.count;
        else {
          scrollLocks.set(parent, {
            count: 1,
            value: parent.style.getPropertyValue("overflow"),
            priority: parent.style.getPropertyPriority("overflow"),
          });
          parent.style.setProperty("overflow", "hidden", "important");
        }
        this.locked.push(parent);
      }
    });
  }
  private release() {
    ++this.generation;
    this.element?.removeEventListener("cancel", this.cancel);
    this.element?.removeEventListener("pointerdown", backdropPress);
    this.element?.removeEventListener("click", this.backdropClick);
    if (this.element) backdropPresses.delete(this.element);
    if (this.element?.open) this.element.close();
    for (const parent of this.locked) {
      const lock = scrollLocks.get(parent);
      if (!lock || --lock.count > 0) continue;
      if (lock.value) parent.style.setProperty("overflow", lock.value, lock.priority);
      else parent.style.removeProperty("overflow");
      scrollLocks.delete(parent);
    }
    this.locked = [];
    if (this.previous?.isConnected) this.previous.focus({ preventScroll: true });
    this.previous = undefined;
  }
  protected disconnected() {
    this.release();
  }
  protected reconnected() {
    if (this.element) this.listen(this.element);
    this.open();
  }
}

/** Native top-layer placement preserves the existing dialog surface and theme. */
export const modal = directive(ModalDirective);

const backdropPresses = new WeakMap<HTMLDialogElement, boolean>();

/** The dialog's own padding shares its target with the backdrop; only the box edges tell them apart. */
const outside = (dialog: HTMLDialogElement, event: MouseEvent) => {
  const box = dialog.getBoundingClientRect();
  return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
};

/** Records whether a press started on the backdrop, outside the dialog's box. */
export function backdropPress(event: PointerEvent) {
  const dialog = event.currentTarget as HTMLDialogElement;
  backdropPresses.set(dialog, event.target === dialog && outside(dialog, event));
}

/**
 * True only for a click that both started and ended on the backdrop. A drag that
 * begins inside the dialog (selecting text in a field) and is released outside it
 * fires a click on the dialog too, and must not close it.
 */
export function isBackdropClick(event: MouseEvent): boolean {
  const dialog = event.currentTarget as HTMLDialogElement;
  const started = backdropPresses.get(dialog) === true;
  backdropPresses.delete(dialog);
  return started && event.target === dialog && outside(dialog, event);
}

/** Keep the share URL selectable when the clipboard is unavailable. */
export async function showCopyField(value: string, label: string, closeLabel: string) {
  await import("@material/web/textfield/outlined-text-field.js");
  const host = document.body.appendChild(document.createElement("div"));
  const close = () => {
    document.removeEventListener("astro:before-swap", close);
    render(nothing, host);
    host.remove();
  };
  document.addEventListener("astro:before-swap", close, { once: true });
  render(html`
    <dialog class="dialog" aria-label=${label} ${modal(close)}>
      <div class="dialog__body">
        <md-outlined-text-field readonly autofocus label=${label} .value=${value}
          @focus=${(event: FocusEvent) => (event.currentTarget as HTMLElement & { select(): void }).select()}
        ></md-outlined-text-field>
      </div>
      <footer class="dialog__actions">
        <button type="button" class="button button--text" @click=${close}>${closeLabel}</button>
      </footer>
    </dialog>
  `, host);
}
