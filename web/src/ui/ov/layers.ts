// The overlay layer stack (module store, like ui/note.ts): who is on top decides who answers Esc. A window opened
// above a drawer (the delete confirm, mockup ④) pushes after it, so one Esc closes the confirm and leaves the drawer.
// Plain array, no subscription: the question is only ever asked inside a key handler, at that moment.
let stack: HTMLElement[] = [];

/** Puts `el` on top; returns its pop. A pop removes that layer wherever it now sits (closes can come out of order)
 *  and a second call is a no-op. */
export function pushLayer(el: HTMLElement): () => void {
  stack.push(el);
  return () => { const i = stack.lastIndexOf(el); if (i >= 0) stack.splice(i, 1); };
}
export const topLayer = (): HTMLElement | null => stack[stack.length - 1] ?? null;
export const isTopLayer = (el: HTMLElement): boolean => topLayer() === el;
/** The layers opened after `el` (above it): a pointerdown inside one of them is not "outside" `el`. */
export function layersAbove(el: HTMLElement): HTMLElement[] {
  const i = stack.lastIndexOf(el);
  return i < 0 ? [] : stack.slice(i + 1);
}
export function __resetLayersForTests(): void { stack = []; }
export const __layersForTests = (): HTMLElement[] => [...stack];
