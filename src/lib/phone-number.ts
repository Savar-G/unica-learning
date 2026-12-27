import { parsePhoneNumberFromString, type MetadataJson } from "libphonenumber-js/core";
import metadata from "@/lib/phone-metadata.json";

export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 40 || !/^[+\d\s().-]+$/.test(raw)) return null;
  const number = parsePhoneNumberFromString(raw, { defaultCountry: "CA", extract: false }, metadata as MetadataJson);
  return number && !number.ext && (number.country === "CA" || number.country === "US") && number.isValid() ? number.number : null;
}
