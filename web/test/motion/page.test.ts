import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { beginOpening, isOpening } from "../../src/motion/intent";
import { endPageSwitch, navigate, PAGE_MOUNTED, pageChanging, pageEntrance, pageMountedHere, watchPageChanges } from "../../src/motion/page";
import { EASE, setReducedSource } from "../../src/motion/tokens";

type Anim = { el: Element; keyframes: Keyframe[]; opts: KeyframeAnimationOptions; finish: () => void; cancel: ReturnType<typeof vi.fn> };
let anims: Anim[] = [], hashes: string[] = [];
const onHash = (e: HashChangeEvent) => { hashes.push(new URL(e.newURL).hash); };
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const lastAnim = () => anims[anims.length - 1];
const finishAll = () => anims.forEach((a) => a.finish());
const slideIns = () => anims.filter((a) => a.keyframes[0].opacity === 0);
const hashWrites = () => hashes;
function mountPage() {
  const hall = document.createElement("div"); hall.className = "v2-hall";
  const page = document.createElement("main"); page.className = "v2-page";
  hall.appendChild(page); document.body.appendChild(hall);
  return page;
}

beforeEach(() => {
  anims = []; hashes = [];
  (Element.prototype as unknown as { animate: unknown }).animate = function (this: Element, keyframes: Keyframe[], opts: KeyframeAnimationOptions) {
    let finish!: () => void;
    const finished = new Promise<void>((r) => { finish = r; });
    const a: Anim = { el: this, keyframes, opts, finish, cancel: vi.fn() };
    anims.push(a);
    return { finished, cancel: a.cancel };
  };
  window.location.hash = "#/v2/now";
});
afterEach(async () => {
  window.removeEventListener("hashchange", onHash);
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  document.body.innerHTML = "";
  vi.useRealTimers();
  window.location.hash = "";
  await tick();
});
const watchHash = async () => { await tick(); window.addEventListener("hashchange", onHash); };

describe("navigate — P2 page slide (§5)", () => {
  it("now → plan slides left: out translateX(-24px) quick/in, then in from +24px base/out after PAGE_MOUNTED", async () => {
    await watchHash();
    const page = mountPage();
    navigate("#/v2/plan");
    expect(lastAnim().el).toBe(page);
    expect(lastAnim().keyframes[1].transform).toBe("translateX(-24px)");
    expect(lastAnim().opts).toMatchObject({ duration: 180, easing: EASE.in, fill: "forwards" });
    finishAll(); await tick();
    expect(window.location.hash).toBe("#/v2/plan");
    const out = lastAnim();
    window.dispatchEvent(new Event(PAGE_MOUNTED)); await tick();
    expect(out.cancel).toHaveBeenCalled();
    expect(lastAnim().keyframes[0].transform).toBe("translateX(24px)");
    expect(lastAnim().opts).toMatchObject({ duration: 260, easing: EASE.out });
  });
  it("plan → now slides the other way", async () => {
    window.location.hash = "#/v2/plan"; await tick();
    mountPage();
    navigate("#/v2/now");
    expect(lastAnim().keyframes[1].transform).toBe("translateX(24px)");
    finishAll(); await tick();
    window.dispatchEvent(new Event(PAGE_MOUNTED)); await tick();
    expect(lastAnim().keyframes[0].transform).toBe("translateX(-24px)");
  });
  it("same page with params, mobile hash, reduced motion: plain assignment, no animation", async () => {
    mountPage();
    window.location.hash = "#/v2/report"; await tick();
    navigate("#/v2/report/2026-W40");
    expect(window.location.hash).toBe("#/v2/report/2026-W40");
    navigate("#/m/now");
    expect(window.location.hash).toBe("#/m/now");
    window.location.hash = "#/v2/now"; await tick();
    setReducedSource(() => true);
    navigate("#/v2/plan");
    expect(window.location.hash).toBe("#/v2/plan");
    expect(anims).toHaveLength(0);
  });
  it("no PAGE_MOUNTED within 800ms still slides in", async () => {
    mountPage();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    navigate("#/v2/plan");
    finishAll();
    await vi.advanceTimersByTimeAsync(0);
    expect(window.location.hash).toBe("#/v2/plan");
    await vi.advanceTimersByTimeAsync(799);
    expect(slideIns()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(slideIns()).toHaveLength(1);
  });
  it("two dock clicks within 180ms: only the newer target is applied, the older never slides in", async () => {
    await watchHash();
    mountPage();
    navigate("#/v2/plan"); navigate("#/v2/stats");
    expect(anims).toHaveLength(1);                               // the newer one carries on the same fade-out
    finishAll(); await tick();
    expect(hashWrites()).toEqual(["#/v2/stats"]);                // the older call gave up after its await
    window.dispatchEvent(new Event(PAGE_MOUNTED)); await tick();
    expect(slideIns()).toHaveLength(1);
  });
  it("navigates at once without Element.animate", () => {
    delete (Element.prototype as unknown as { animate?: unknown }).animate;
    mountPage();
    navigate("#/v2/plan");
    expect(window.location.hash).toBe("#/v2/plan");
  });
});

describe("navigate — the route changes under a fade-out", () => {
  it("someone else changes the page during the fade (a typed address): the fade is dropped, theirs enters, plan never lands", async () => {
    await watchHash();
    const page = mountPage();
    navigate("#/v2/plan");
    const out = lastAnim();
    window.location.hash = "#/v2/stats";
    pageMountedHere("stats", "now");
    expect(out.cancel).toHaveBeenCalled();
    const ins = anims.filter((a) => a.el === page && a.keyframes[0].opacity === 0);
    expect(ins).toHaveLength(1);
    expect(ins[0].keyframes[0].transform).toBe("translateX(24px)");   // now → stats: from the right
    finishAll(); await tick(); await tick();
    expect(window.location.hash).toBe("#/v2/stats");
    expect(hashWrites()).not.toContain("#/v2/plan");
  });
  it("the hash leaves v2 during the fade (the 手机版 key, back to a #/m entry): no hash write after it", async () => {
    mountPage();
    navigate("#/v2/plan");
    const out = lastAnim();
    window.location.hash = "#/m/now";
    finishAll(); await tick(); await tick();
    expect(window.location.hash).toBe("#/m/now");
    expect(out.cancel).toHaveBeenCalled();
    expect(slideIns()).toHaveLength(0);
  });
  it("only the query changes during the fade: the fade is undone, the hash stays", async () => {
    mountPage();
    navigate("#/v2/plan");
    const out = lastAnim();
    window.location.hash = "#/v2/now?x=1";
    finishAll(); await tick(); await tick();
    expect(window.location.hash).toBe("#/v2/now?x=1");
    expect(out.cancel).toHaveBeenCalled();
  });
  it("back / forward to the pending target itself during the fade: slides in at the fade's end, no 800ms wait", async () => {
    mountPage();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    navigate("#/v2/plan");
    window.location.hash = "#/v2/plan";
    pageMountedHere("plan", "now");                               // its PAGE_MOUNTED before navigate listens
    expect(slideIns()).toHaveLength(0);                           // ours: navigate slides it in
    finishAll();
    await vi.advanceTimersByTimeAsync(0);
    expect(slideIns()).toHaveLength(1);
    expect(slideIns()[0].keyframes[0].transform).toBe("translateX(24px)");
  });
  it("a new fade-out starts from the page as it is (a slide-in mid-way), not from opacity 1", () => {
    const page = mountPage();
    page.style.opacity = "0.4";
    navigate("#/v2/plan");
    expect(lastAnim().keyframes[0].opacity).toBe("0.4");
  });
  it("rapid clicks the other way: the entrance takes the newest direction", async () => {
    window.location.hash = "#/v2/plan"; await tick();
    mountPage();
    navigate("#/v2/stats"); navigate("#/v2/now");
    finishAll(); await tick();
    expect(window.location.hash).toBe("#/v2/now");
    pageMountedHere("now", "plan"); await tick();
    expect(pageEntrance()!.dir).toBe(-1);
    expect(lastAnim().keyframes[0].transform).toBe("translateX(-24px)");
  });
  it("endPageSwitch (V2App unmount) stops a navigate in flight: no hash write afterwards", async () => {
    mountPage();
    navigate("#/v2/plan");
    endPageSwitch();
    finishAll(); await tick();
    expect(window.location.hash).toBe("#/v2/now");
  });
});

describe("pageMountedHere / pageEntrance — the page entrance window", () => {
  it("a page change opens the window: dir from the page order, slideEnd = mounted + base", () => {
    mountPage();
    const at = performance.now();
    pageMountedHere("plan", "now");
    const pe = pageEntrance()!;
    expect(pe).toMatchObject({ dir: 1, open: true });
    expect(pe.mountedAt).toBeGreaterThanOrEqual(at);
    expect(pe.slideEnd).toBe(pe.mountedAt + 260);
  });
  it("not navigate's: plays only the entrance, from the old page's side", () => {
    const page = mountPage();
    pageMountedHere("now", "plan");
    expect(anims).toHaveLength(1);
    expect(anims[0].el).toBe(page);
    expect(anims[0].keyframes[0]).toMatchObject({ opacity: 0, transform: "translateX(-24px)" });
  });
  it("the first mount (no previous page) is the app opening: no slide, no window", () => {
    mountPage();
    const seen = vi.fn();
    window.addEventListener(PAGE_MOUNTED, seen);
    pageMountedHere("now", null);
    window.removeEventListener(PAGE_MOUNTED, seen);
    expect(seen).toHaveBeenCalledOnce();
    expect(anims).toHaveLength(0);
    expect(pageEntrance()).toBeNull();
  });
  it("the first real page change ends the opening: B's boards follow the entrance window, not the ignition", () => {
    mountPage();
    beginOpening();
    pageMountedHere("now", null);                                // page A: the opening goes on
    expect(isOpening()).toBe(true);
    pageMountedHere("plan", "now");                              // B
    expect(isOpening()).toBe(false);
    expect(pageEntrance()).toMatchObject({ dir: 1, open: true });
  });
  it("back to the current page while the fade-out runs: the newest (current) target wins, the fade is undone", async () => {
    await watchHash();
    const page = mountPage();
    navigate("#/v2/plan");
    const out = lastAnim();
    navigate("#/v2/now");                                        // the dock key of the page still showing
    expect(out.cancel).toHaveBeenCalled();
    expect(lastAnim().keyframes[0]).toMatchObject({ opacity: 0, transform: "translateX(0px)" });
    finishAll(); await tick();
    expect(window.location.hash).toBe("#/v2/now");
    expect(hashWrites()).toEqual([]);
    expect(anims.filter((a) => a.el === page)).toHaveLength(2); // the fade-out and its undo, nothing after
  });
  it("the same page without its query (NoteForm's 前往 to the week open): the query is cleared, no slide", async () => {
    mountPage();
    window.location.hash = "#/v2/timeline/2026-W45?day=2026-11-04"; await tick();
    navigate("#/v2/timeline/2026-W45");
    expect(window.location.hash).toBe("#/v2/timeline/2026-W45");
    expect(anims).toHaveLength(0);
  });
  it("is null during the app opening", () => {
    mountPage();
    pageMountedHere("plan", "now");
    beginOpening();
    expect(pageEntrance()).toBeNull();
  });
});

describe("watchPageChanges — the page-change mark", () => {
  const hc = (from: string, to: string) => window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: `http://x/${from}`, newURL: `http://x/${to}` }));
  it("a hashchange to another page, before it has mounted: marked", () => {
    const off = watchPageChanges();
    pageMountedHere("now", null);
    hc("#/v2/now", "#/v2/plan");
    off();
    expect(pageChanging()).toBe(true);
  });
  it("a browser runs React's commit (and so pageMountedHere) before a later hashchange listener: no stale mark", () => {
    const off = watchPageChanges();
    pageMountedHere("now", null);
    pageMountedHere("plan", "now");                              // the new page already mounted
    hc("#/v2/now", "#/v2/plan");                                 // this listener's turn only now
    off();
    expect(pageChanging()).toBe(false);
  });

  // popstate fires before hashchange (React listens only to the latter), so its mark always precedes the render
  const pop = (hash: string) => { window.history.replaceState(null, "", hash); window.dispatchEvent(new PopStateEvent("popstate")); };
  it("popstate to another v2 page marks a change", () => {
    const off = watchPageChanges();
    pageMountedHere("now", null);
    pop("#/v2/plan");
    off();
    expect(pageChanging()).toBe(true);
  });
  it.each(["#/m/now", "#/v2/now?x=1"])("popstate to %s (phone, or the mounted page with a query) marks nothing", (hash) => {
    const off = watchPageChanges();
    pageMountedHere("now", null);
    pop(hash);
    off();
    expect(pageChanging()).toBe(false);
  });
});
