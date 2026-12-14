import type { Prefs } from "../prefs/types";
import { reduced } from "../motion/tokens";

/** The live motion settings every board and ink element reads at the moment it animates. The effects are fixed
 *  (motion §10: the fx / ofx menus are gone; prefs still store the old choices, never read); the speed comes from
 *  prefs via V2App; `origin` is where the last language / world switch was clicked. */
export const motion = {
  fx: { load: "flicker", lang: "morph", data: "roll" } as const,
  ofx: { load: "rise", lang: "slide", data: "roll" } as const,
  speed: 1,
  origin: null as { x: number; y: number } | null,
};

export function setMotion(p: Pick<Prefs, "speed">): void { motion.speed = p.speed; }

/** The system's reduce-motion or the 动效 switch (motion/tokens reduced(), injected by V2App / MobileApp). Read on
 *  every call, so either one turned on mid-session takes effect at the next change. */
export const reducedMotion = reduced;

export function __resetMotionForTests(): void { motion.speed = 1; motion.origin = null; }
