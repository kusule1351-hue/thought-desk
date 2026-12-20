/**
 * Which dates in a database are pressing. A date says nothing about that by
 * itself (it can be a birthday), so only a database with a Status has due
 * dates: its first date property, while the row isn't done.
 */

import { clock } from '../clock.svelte';
import { databases } from '../databases.svelte';
import type { DateValue, DbRow, Property } from '../types';
import { option } from './schema';

/** Whether `p` is a row's due date, and the day has come (or gone). */
export function dueNow(dbId: string, row: DbRow, p: Property): boolean {
  if (p.type !== 'date') return false;
  const props = databases.props(dbId);
  if (props.find((x) => x.type === 'date')?.id !== p.id) return false;
  const status = props.find((x) => x.type === 'status');
  if (!status || option(status, databases.get(row, status))?.group === 'done') return false;
  const v = databases.get(row, p) as DateValue | null;
  return !!v?.start && (v.end ?? v.start).slice(0, 10) <= clock.today;
}
