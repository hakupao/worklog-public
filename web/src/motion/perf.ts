/** Per-device fallback level (§12): 1 = W3 samples half the dots, 2 = also no canvas ghosts, 3 = also FLIP moves
 *  without ghosts. Stored per device in localStorage["wl-degrade"] ("0"–"3"; set once with ?degrade=N, an empty
 *  ?degrade= removes it); otherwise ≤ 4 cores → 1, else 0. Detecting dropped frames on the first world switch is
 *  round 2. Storage failures (a private window) fall back to the core count. */
const KEY = "wl-degrade";

function readSearch(): void {
  try {
    const v = new URLSearchParams(location.search).get("degrade");
    if (v === "") localStorage.removeItem(KEY);
    else if (v !== null && /^[0-3]$/.test(v)) localStorage.setItem(KEY, v);
  } catch { /* not kept: the core count decides */ }
}
readSearch();

export function degrade(): 0 | 1 | 2 | 3 {
  try {
    const v = localStorage.getItem(KEY);
    if (v !== null && /^[0-3]$/.test(v)) return +v as 0 | 1 | 2 | 3;
  } catch { /* unreadable: the core count decides */ }
  const n = navigator.hardwareConcurrency;
  return n > 0 && n <= 4 ? 1 : 0;
}

/** Tests: re-read ?degrade= (as a fresh page load would). */
export function __resetPerfForTests(): void { readSearch(); }
