import { addDays } from "@/lib/family-time";

export const EARLIEST_DAYS = 14;
export const LATEST_AFTER_DELIVERY_DAYS = 28;
export const LATEST_AFTER_SHIPPING_DAYS = 35;

export interface NextBookInput {
  shippedOn: string | null;
  deliveredOn: string | null;
  today: string;
  ended: boolean;
  pausedWeeks?: number;
}

export type NextBook =
  | { kind: "first_book_coming" }
  | { kind: "range"; earliest: string; latest: string }
  | { kind: "past_estimate" }
  | { kind: "none" };

function day(value: string, name: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || addDays(value, 0) !== value) throw new RangeError(`${name} is not a calendar date`);
  return value;
}

export function nextBook({ shippedOn, deliveredOn, today, ended, pausedWeeks = 0 }: NextBookInput): NextBook {
  day(today, "today");
  if (ended) return { kind: "none" };
  if (shippedOn === null) return { kind: "first_book_coming" };
  const shipped = day(shippedOn, "shippedOn");
  if (!Number.isInteger(pausedWeeks) || pausedWeeks < 0) throw new RangeError("Invalid paused weeks");
  const offset = pausedWeeks * 7;
  const latest = addDays(deliveredOn === null ? addDays(shipped, LATEST_AFTER_SHIPPING_DAYS) : addDays(day(deliveredOn, "deliveredOn"), LATEST_AFTER_DELIVERY_DAYS), offset);
  if (today > latest) return { kind: "past_estimate" };
  return { kind: "range", earliest: addDays(shipped, EARLIEST_DAYS + offset), latest };
}
