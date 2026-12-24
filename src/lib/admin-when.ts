import { PACIFIC_ZONE, partsInZone } from "@/lib/family-time";

const PACIFIC: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
};

export function when(iso: string | null): string {
  if (!iso) return "-";
  const part = partsInZone(iso, PACIFIC_ZONE, PACIFIC);
  return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}`;
}
