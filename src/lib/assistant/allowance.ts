/**
 * The allowance, said as people count it: questions, not money. The server's
 * numbers are millionths of a dollar and are never shown; a question's cost
 * is the server's own estimate (`perQuestion`), and the count is rounded to
 * a number that doesn't pretend to be exact.
 */

import type { Allowance } from './client';

/** Exact below 20, then the nearest 5 below 100, 10 below 1000, 50 above. */
export function friendly(n: number): number {
  const x = Math.max(0, n);
  if (x < 20) return Math.round(x);
  const step = x < 100 ? 5 : x < 1000 ? 10 : 50;
  return Math.round(x / step) * step;
}

const questions = (money: number, per: number) => friendly(money / per);

/** Roughly how many questions the month holds, and how many are left. */
export function monthly(a: Allowance): { total: number; left: number } {
  return { total: questions(a.limit, a.perQuestion), left: questions(Math.max(0, a.limit - a.used), a.perQuestion) };
}

/** Pro: roughly how many questions are left today. */
export function leftToday(a: Allowance): number | null {
  return a.today ? questions(Math.max(0, a.today.limit - a.today.used), a.perQuestion) : null;
}

/** How much of the month is used, in whole percent. */
export function percentUsed(a: Allowance): number {
  return a.limit > 0 ? Math.max(0, Math.min(100, Math.round((a.used / a.limit) * 100))) : 0;
}

/** The first day of next month (the server counts months in UTC). */
export function renewal(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 12));
}
