import { HttpError } from "./workflows.js";

const comparable = (value: unknown) => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value) && !Number.isNaN(Date.parse(value))) return Date.parse(value);
  return value ?? null;
};

/** Refuses a save that would silently replace someone else's newer edit. Older clients send no expectation. */
export function requireLoadedValues<T extends Record<string, unknown>>(expected: T | undefined, stored: Record<keyof T, unknown>): void {
  if (!expected) return;
  if ((Object.keys(expected) as (keyof T)[]).some(key => comparable(expected[key]) !== comparable(stored[key])))
    throw new HttpError(409, "STALE_RECORD", "Someone else changed this record. Reload it before saving.");
}
