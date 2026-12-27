import { createPacificPartsFormatter } from "@/lib/family-time";

const minuteParts = createPacificPartsFormatter({
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function when(iso: string | null): string {
  if (!iso) return "-";
  const part = minuteParts(iso);
  return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}`;
}
