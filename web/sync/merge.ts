// Three-way merge of one record, as BreezyKit's Merge: each field takes the side that changed it, the server's when
// both did; text or notes both sides changed differently, or changed on one side and deleted on the other, go into a
// copy card so that nothing typed is lost.

import { planted } from "./plant.ts";
import type { SyncRecord } from "./records.ts";

const TEXTS = ["text", "notes"];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function equalRecords(a: SyncRecord | null | undefined, b: SyncRecord | null | undefined): boolean {
  if (!a || !b) return a === b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && same(a[k], b[k]));
}

/** Text or notes as an edit's end leaves them (`finishEdit`): a page that goes sends them as typed, and may store either. */
const ended = (v: unknown) => (typeof v === "string" ? v.trimEnd() : v ?? "");
const sameText = (a: unknown, b: unknown) => same(ended(a), ended(b));

/** Whether text or notes differ, but for the space at their ends. */
export const textChanged = (a: SyncRecord, b: SyncRecord) => TEXTS.some((k) => !sameText(a[k], b[k]));

/** What was typed into `r`, as a card of its own, which the store finds a place for; null when that is nothing. */
export function copyOf(r: SyncRecord): SyncRecord | null {
  return TEXTS.some((k) => ended(r[k])) ? structuredClone(r) : null;
}

export function mergeRecord(base: SyncRecord | null | undefined, local: SyncRecord, incoming: SyncRecord): { record: SyncRecord; copy: SyncRecord | null } {
  if (planted("merge-local")) return { record: local, copy: null };
  base ??= {};
  if (incoming.deleted === true || local.deleted === true) {
    const survivor = incoming.deleted === true ? (local.deleted === true ? null : local) : incoming;
    const marker = incoming.deleted === true ? incoming : local;
    return { record: marker, copy: survivor && textChanged(survivor, base) ? copyOf(survivor) : null };
  }
  const record: SyncRecord = {};
  // then the copy has all that was typed here, and the card none of it
  const conflict = TEXTS.some((k) => !sameText(local[k], base[k]) && !sameText(incoming[k], base[k]) && !sameText(incoming[k], local[k]));
  for (const k of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(incoming)])) {
    const b = base[k], l = local[k], i = incoming[k];
    const text = TEXTS.includes(k), alike = text ? sameText : same;
    // a space just typed is a change too, and stays
    const mine = !same(l, b) && (alike(i, b) || alike(i, l)) && !(conflict && text);
    const v = mine ? l : i;
    if (v !== undefined) record[k] = v;
  }
  return { record, copy: conflict ? copyOf(local) : null };
}
