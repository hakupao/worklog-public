/** A 案件's 依頼元 are stored as ONE string joined by "、" — same rule as the server's
 *  server/src/requesters.ts (split also accepts "," / "，"; blanks and repeats dropped). */
export const REQUESTER_SEPARATOR = "、";

export function splitRequesters(requester: string): string[] {
  const parts = requester.split(/[、,，]/).map((p) => p.trim()).filter(Boolean);
  return [...new Set(parts)];
}

/** How many 案件 name each 依頼元 (a 案件 with two requesters counts for both): the Listbox's 「n 件」 hint. */
export function countByRequester(tasks: { requester: string }[]): Map<string, number> {
  const n = new Map<string, number>();
  for (const t of tasks) for (const r of splitRequesters(t.requester)) n.set(r, (n.get(r) ?? 0) + 1);
  return n;
}

export function joinRequesters(names: string[]): string {
  return names.join(REQUESTER_SEPARATOR);
}
