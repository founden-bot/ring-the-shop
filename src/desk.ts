/**
 * The front desk: which shop a caller is put through to, and how much of the line is used up today and in the last 30 days.
 *
 * A caller's number is kept only as a salted hash, so the same phone finds its own shop again.
 */
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./index.ts";

const day = (at: number): string => new Date(at).toISOString().slice(0, 10);
const FORTNIGHT = 14 * 86_400_000;
const MONTH = 30 * 86_400_000;

export class FrontDesk extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS shops (code TEXT PRIMARY KEY, opened INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS callers (caller TEXT PRIMARY KEY, code TEXT NOT NULL, seen INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS calls (day TEXT NOT NULL, caller TEXT NOT NULL, calls INTEGER NOT NULL, seconds INTEGER NOT NULL, PRIMARY KEY (day, caller));
    `);
  }

  /** A new shop's four digits. Never one that is in use. */
  open(): string {
    const now = Date.now();
    this.ctx.storage.sql.exec("DELETE FROM shops WHERE opened < ?", now - FORTNIGHT);
    this.ctx.storage.sql.exec("DELETE FROM callers WHERE seen < ?", now - FORTNIGHT);
    this.ctx.storage.sql.exec("DELETE FROM calls WHERE day <= ?", day(now - MONTH));
    for (;;) {
      const code = String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0]! % 9000));
      if (this.has(code)) continue;
      this.ctx.storage.sql.exec("INSERT INTO shops (code, opened) VALUES (?, ?)", code, now);
      return code;
    }
  }

  has(code: string): boolean {
    return this.ctx.storage.sql.exec("SELECT 1 FROM shops WHERE code = ?", code).toArray().length > 0;
  }

  shopOf(caller: string): string | null {
    const row = this.ctx.storage.sql.exec<{ code: string }>("SELECT code FROM callers WHERE caller = ?", caller).toArray()[0];
    return row && this.has(row.code) ? row.code : null;
  }

  remember(caller: string, code: string): void {
    this.ctx.storage.sql.exec("INSERT INTO callers (caller, code, seen) VALUES (?, ?, ?) ON CONFLICT (caller) DO UPDATE SET code = excluded.code, seen = excluded.seen", caller, code, Date.now());
  }

  /** Whether this caller may be put through now: null, or the sentence that says why not. */
  admit(caller: string): string | null {
    const d = day(Date.now());
    const total = this.ctx.storage.sql.exec<{ s: number }>("SELECT COALESCE(SUM(seconds), 0) AS s FROM calls WHERE day = ?", d).one().s;
    if (total >= Number(this.env.MINUTES_A_DAY) * 60) return "The line has had all the calls it can take today. It opens again tomorrow. Thank you for ringing.";
    const mine = this.ctx.storage.sql.exec<{ calls: number }>("SELECT calls FROM calls WHERE day = ? AND caller = ?", d, caller).toArray()[0]?.calls ?? 0;
    const month = this.ctx.storage.sql.exec<{ s: number }>("SELECT COALESCE(SUM(seconds), 0) AS s FROM calls WHERE day > ?", day(Date.now() - MONTH)).one().s;
    if (month >= Number(this.env.MINUTES_IN_30_DAYS) * 60) return "The practice line has had all the calls it can take this month. Thank you for ringing.";
    if (mine >= Number(this.env.CALLS_A_DAY_PER_CALLER)) return "You have rung the shop as often as one phone can today. It opens again for you tomorrow.";
    this.ctx.storage.sql.exec("INSERT INTO calls (day, caller, calls, seconds) VALUES (?, ?, 1, 0) ON CONFLICT (day, caller) DO UPDATE SET calls = calls + 1", d, caller);
    return null;
  }

  spent(caller: string, seconds: number): void {
    const s = Math.max(0, Math.ceil(seconds));
    this.ctx.storage.sql.exec("INSERT INTO calls (day, caller, calls, seconds) VALUES (?, ?, 0, ?) ON CONFLICT (day, caller) DO UPDATE SET seconds = seconds + excluded.seconds", day(Date.now()), caller, s);
  }
}
