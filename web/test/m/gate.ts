import { vi } from "vitest";

/** Holds every request whose URL matches until the returned function is called (the fetch stub already in place
 *  answers it then): a day / range that is still loading, for the keep-previous tests. */
export function gate(match: (url: string) => boolean): () => void {
  const inner = globalThis.fetch;
  let open!: () => void;
  const p = new Promise<void>((r) => { open = r; });
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => { if (match(String(u))) await p; return inner(u, init); }));
  return open;
}
