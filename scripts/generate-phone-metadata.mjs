import { writeFileSync } from "node:fs";
import full from "libphonenumber-js/metadata.max.json";

const { version, country_calling_codes, countries } = full;
const codes = country_calling_codes["1"];
const metadata = { version, country_calling_codes: { 1: codes }, countries: Object.fromEntries(codes.map((code) => [code, countries[code]])), nonGeographic: {} };
const target = "src/lib/phone-metadata.json";
writeFileSync(target, `${JSON.stringify(metadata)}\n`);
console.log(`Generated ${target}: ${codes.length} countries`);
