import { useEffect, useState } from "react";
import { d, DUR, reduced } from "../../motion/tokens";

/** enter = the first frame after mount (the in-keyframes start), open = settled, exit = playing out before unmount.
 *  CSS keys motion on [data-ov=enter|open|exit]; enter and open carry the same animation so the switch never restarts it. */
export type OvState = "enter" | "open" | "exit";

/** Keeps a closed overlay mounted for `exitMs` so its exit keyframes can play (表 DUR.base, 里 DUR.slow). Under
 *  reduced motion (system setting or the 动效 switch) the hold is 0: it unmounts in the same render that closes it. */
export function usePresence(open: boolean, exitMs: number): { mounted: boolean; state: OvState } {
  const ms = reduced() ? 0 : exitMs;
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<OvState>(open ? "enter" : "exit");
  const [prev, setPrev] = useState(open);
  // derived during render (not in an effect): the first render after `open` flips already carries the new state
  if (open !== prev) {
    setPrev(open);
    if (open) { setMounted(true); setState("enter"); }
    else { setState("exit"); if (ms === 0) setMounted(false); }
  }
  useEffect(() => {
    if (state === "enter") { const id = requestAnimationFrame(() => setState("open")); return () => cancelAnimationFrame(id); }
    if (state === "exit" && mounted) { const id = setTimeout(() => setMounted(false), ms); return () => clearTimeout(id); }
  }, [state, mounted, ms]);
  return { mounted, state };
}

// Close lengths (motion tokens §3): 表 fade + drift DUR.base, 里 phosphor power-off DUR.slow, speed-scaled; usePresence
// makes it 0 under reduced motion. Shared by Window, the drawer and the phone Sheet. Desktop reads the world store; the
// phone shell's world is its theme (html.m data-m-theme: dark = 里 grammar, light / unset = 表) — its world store is not.
export function exitMs(world: string): number {
  const h = document.documentElement;
  const ura = h.classList.contains("m") ? h.dataset.mTheme === "dark" : world === "ura";
  return d(ura ? DUR.slow : DUR.base);
}
