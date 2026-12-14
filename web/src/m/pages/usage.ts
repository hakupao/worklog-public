import type { Session } from "../../api/types";
import { fmtMoney } from "../../i18n/format";
import type { Lang } from "../../prefs/types";

// The phone's reads of the dashboard's AI parts and of a session's tokens, shape-checked in one place (PLAN D6): an old
// cached chunk, an old server or a half-shaped fixture can send any of them missing or odd. A part that isn't what the
// page expects is null (its block is left out, or its figure reads --), a bad row is skipped; nothing here throws.

type Obj = Record<string, unknown>;
const obj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === "string";
const rowsOf = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(obj) : []);
const aiOf = (d: unknown): Obj | null => (obj(d) && obj(d.ai) ? d.ai : null);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const AGENT_NAME: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", antigravity: "Antigravity" };

/** A cost as the page writes it: the amount and whether some usage under it had no price (shown with a `+`). */
export interface Cost { usd: number; partial: boolean }
/** "$71.44", "$71.44+" when partial, "--" for none. */
export const costText = (c: Cost | null, lang: Lang) => (c ? `${fmtMoney(c.usd, lang)}${c.partial ? "+" : ""}` : "--");

export interface DayUsage { tokens: number; cost: number; partial: boolean }
/** `ai.daily` by date (never by index); null when the server sent no such series. */
export function dailyOf(d: unknown): Map<string, DayUsage> | null {
  const ai = aiOf(d);
  if (!ai || !Array.isArray(ai.daily)) return null;
  const out = new Map<string, DayUsage>();
  for (const r of rowsOf(ai.daily)) {
    if (!str(r.date) || !DATE.test(r.date) || !num(r.tokens) || !num(r.cost_usd)) continue;
    out.set(r.date, { tokens: Math.max(0, r.tokens), cost: Math.max(0, r.cost_usd), partial: r.cost_partial === true });
  }
  return out;
}
/** A day with nothing used reads --, not 0 (PLAN §4). */
export const hasUsage = (u: DayUsage | undefined): u is DayUsage => !!u && (u.tokens > 0 || u.cost > 0 || u.partial);

/** The range's total cost (overview.cost_usd); null when the overview has none. */
export function overviewCost(d: unknown): Cost | null {
  const o = obj(d) && obj(d.overview) ? d.overview : null;
  return o && num(o.cost_usd) ? { usd: o.cost_usd, partial: o.cost_partial === true } : null;
}

/** 按模型: name and total tokens, most first; rows with nothing used left out. */
export function modelRows(d: unknown): { model: string; total: number }[] {
  const ai = aiOf(d);
  return rowsOf(ai?.by_model).filter((r) => str(r.model) && num(r.total) && r.total > 0)
    .map((r) => ({ model: r.model as string, total: r.total as number })).sort((a, b) => b.total - a.total);
}

export interface GroupRow { key: string; sessions: number; minutes: number; cost: Cost | null }
/** 按机器 / 按 agent: sessions, minutes and cost (null = none of it priced), most minutes first. */
export function groupRows(d: unknown, part: "by_machine" | "by_agent"): GroupRow[] {
  const ai = aiOf(d), field = part === "by_machine" ? "machine" : "agent";
  return rowsOf(ai?.[part]).filter((r) => str(r[field]) && num(r.minutes) && num(r.sessions)).map((r) => ({
    key: r[field] as string, sessions: r.sessions as number, minutes: r.minutes as number,
    cost: num(r.cost_usd) ? { usd: r.cost_usd, partial: r.cost_partial === true } : null,
  })).sort((a, b) => b.minutes - a.minutes);
}

/** 按依頼元: the server's rows (minutes desc), with their cost. */
export function requesterCostRows(d: unknown): { requester: string; minutes: number; cost: Cost | null }[] {
  const rs = obj(d) ? d.requesters : null;
  return rowsOf(rs).filter((r) => str(r.requester) && num(r.minutes)).map((r) => ({
    requester: r.requester as string, minutes: r.minutes as number,
    cost: num(r.cost_usd) ? { usd: r.cost_usd, partial: r.cost_partial === true } : null,
  }));
}

export interface TopSession { id: string; summary: string; usd: number; tokens: number; startedAt: string }
/** 最贵的 session: the first n of the server's list (it is cost desc already). */
export function topSessionRows(d: unknown, n = 5): TopSession[] {
  const ai = aiOf(d);
  return rowsOf(ai?.top_sessions).filter((r) => str(r.id) && num(r.cost_usd) && str(r.started_at) && Number.isFinite(Date.parse(r.started_at)))
    .slice(0, n).map((r) => ({ id: r.id as string, summary: str(r.summary) ? r.summary : "", usd: r.cost_usd as number, tokens: num(r.tokens) ? r.tokens : 0, startedAt: r.started_at as string }));
}

/** One model's tokens as a session carries them (uncached input, output, cache reads and both cache writes); 0 for a bad row. */
const modelTotal = (r: unknown) => (obj(r) ? ["input", "output", "cache_read", "cache_write_5m", "cache_write_1h"].reduce((n, k) => n + (num(r[k]) ? (r[k] as number) : 0), 0) : 0);

export interface SessionUsage {
  tokens: number; subagent: number;
  /** null = none of it priced */
  cost: number | null; partial: boolean;
  /** model names, most tokens first */
  models: string[];
}
/** A session's tokens, cost and models; null when its tokens were never collected (or are not the expected shape). */
export function sessionUsage(s: Pick<Session, "tokens">): SessionUsage | null {
  const tk: unknown = s.tokens;
  if (!obj(tk) || !obj(tk.by_model)) return null;
  const per = Object.entries(tk.by_model).map(([m, r]) => [m, modelTotal(r)] as const);
  const tokens = per.reduce((n, [, v]) => n + v, 0);
  const subagent = obj(tk.subagent) ? Object.values(tk.subagent).reduce<number>((n, r) => n + modelTotal(r), 0) : 0;
  const cost = num(tk.cost_usd) ? tk.cost_usd : null;
  return {
    tokens, subagent, cost, partial: tk.cost_partial === true || (cost === null && tokens > 0),
    models: per.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([m]) => m),
  };
}

/** A timeline row's share of a session's value on the day shown (PLAN D7): value × minutes_on_day / minutes_effective,
 *  the same split as the row's minutes. The whole value when the row is not split (no minutes_on_day) or the session
 *  has no minutes; null stays null. */
export function dayShare(value: number | null, s: Pick<Session, "minutes_on_day" | "minutes_effective">): number | null {
  if (value === null || !num(value)) return null;
  const on = s.minutes_on_day, all = s.minutes_effective;
  if (on === undefined || on === null || !num(on) || !num(all) || all <= 0) return value;
  return (value * on) / all;
}
