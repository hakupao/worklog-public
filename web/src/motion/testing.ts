// Tests only: led/testing's __resetLedForTests calls this before every test (test/setup.ts). No production import.
import { __resetIntentForTests } from "./intent";
import { langRelease } from "./langHold";
import { __resetPageForTests } from "./page";
import { __resetPerfForTests } from "./perf";
import { setOrigin } from "./ripple";
import { setFetchingSource } from "./settle";
import { __resetTokensForTests, osReduced, setReducedSource } from "./tokens";

/** Every module-level motion state back to its start: the rankDelay batch and its frame, speed, the intent and the
 *  opening, the page switch (its pending navigate and entrance window), the fetching and reduced sources, the degrade
 *  level, the language hold (its round and parked paints) and the ripple origin. */
export function __resetMotionForTests(): void {
  __resetTokensForTests();
  __resetIntentForTests();
  __resetPageForTests();
  setFetchingSource(() => 0);
  setReducedSource(osReduced);
  __resetPerfForTests();
  langRelease();
  setOrigin(null);
}
