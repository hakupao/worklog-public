// web/test/m/anim-env.ts — the phone motion tests' environment (设计 §3). jsdom has no matchMedia, so the phone's
// reducedMotion() is always true there and every phone test sees final states; installAnim() turns motion on for one
// test (matchMedia answering false) and gives jsdom a WAAPI stub. Spy on Element.prototype.animate after installing
// to see the calls. uninstallAnim() puts both back. Note: matchMedia matches:false also makes systemDark() answer
// light, so a theme test sets the theme choice itself. jsdom has no getAnimations either: the stub answers each
// element's fake animations still running (only when animate is the stub too).
import { vi } from "vitest";

const NONE = Symbol("none");
let saved: typeof Element.prototype.animate | typeof NONE | null = null;
let savedGet: typeof Element.prototype.getAnimations | typeof NONE | null = null;
let live = new WeakMap<Element, Animation[]>();

/** A fake Animation: `finished` stays pending until finish() (resolves) or cancel() (rejects), as a real one does. */
function fakeAnimation(this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions): Animation {
  let done!: () => void, fail!: (e: unknown) => void;
  const finished = new Promise<Animation>((res, rej) => { done = () => res(a); fail = rej; });
  finished.catch(() => {});
  const a = {
    finished,
    playState: "running",
    finish() { if (a.playState === "running") { a.playState = "finished"; done(); } },
    cancel() { if (a.playState === "running") { a.playState = "idle"; fail(new DOMException("cancelled", "AbortError")); } },
    effect: { target: this, getKeyframes: () => keyframes, getTiming: () => (typeof options === "number" ? { duration: options } : options ?? {}) },
  } as unknown as Animation & { playState: string };
  live.set(this, [...(live.get(this) ?? []), a]);
  return a;
}

export function installAnim(): void {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }));
  if (saved !== null) return;
  const proto = Element.prototype as { animate?: typeof Element.prototype.animate };
  saved = Object.prototype.hasOwnProperty.call(proto, "animate") ? proto.animate! : NONE;
  const get = Element.prototype as { getAnimations?: typeof Element.prototype.getAnimations };
  savedGet = Object.prototype.hasOwnProperty.call(get, "getAnimations") ? get.getAnimations! : NONE;
  if (typeof proto.animate !== "function") {
    proto.animate = fakeAnimation as typeof Element.prototype.animate;
    if (typeof get.getAnimations !== "function")
      get.getAnimations = function (this: Element) { return (live.get(this) ?? []).filter((a) => a.playState === "running"); };
  }
}

export function uninstallAnim(): void {
  // first: a test's spy on animate wraps the stub; vitest runs afterEach hooks in reverse, so setup.ts's
  // restoreAllMocks comes after this one and would put the stub back on the prototype once it was deleted
  vi.restoreAllMocks();
  const proto = Element.prototype as { animate?: typeof Element.prototype.animate };
  if (saved === NONE) delete proto.animate;
  else if (saved !== null) proto.animate = saved;
  saved = null;
  const get = Element.prototype as { getAnimations?: typeof Element.prototype.getAnimations };
  if (savedGet === NONE) delete get.getAnimations;
  else if (savedGet !== null) get.getAnimations = savedGet;
  savedGet = null;
  live = new WeakMap();
  vi.unstubAllGlobals();
}
