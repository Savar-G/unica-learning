import type { ReactNode } from "react";
import { cleanRegion, COUNTRY_LABELS, REGION_SUBDIVISIONS, type Region } from "@/lib/assessment-v2-attempt/regions";
import { REGION_COUNTRIES, type RegionCountry } from "@/lib/assessment-v2-attempt/types";

export interface RegionChoice { country: RegionCountry | ""; subdivision: string }

export const regionChoice = (region: Region | null): RegionChoice => region ?? { country: "", subdivision: "" };

export const regionHint = (name: string) => `Choose where ${name} lives.`;

export const regionFieldToFix = (prefix: string, value: RegionChoice): string | null =>
  !value.country ? `${prefix}-country` : cleanRegion(value) ? null : `${prefix}-subdivision`;

const SUBDIVISION_LABEL: Readonly<Record<RegionCountry, string>> = { CA: "Province or territory", US: "State" };

interface SelectProps {
  id: string;
  label: string;
  value: string;
  options: Readonly<Record<string, string>>;
  placeholder: string;
  onChange: (value: string) => void;
  bad: boolean;
  error: string;
  hint?: ReactNode;
}

function Select({ id, label, value, options, placeholder, onChange, bad, error, hint }: SelectProps) {
  const described = [hint ? `h-${id}` : "", bad ? `e-${id}` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className={`fld${bad ? " bad" : ""}`}>
      <label htmlFor={id}>{label}</label>
      <select id={id} required value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={bad} aria-describedby={described}>
        {!value && <option value="" disabled>{placeholder}</option>}
        {Object.entries(options).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select>
      {hint && <span className="hint" id={`h-${id}`}>{hint}</span>}
      {bad && <span className="err" id={`e-${id}`}>{error}</span>}
    </div>
  );
}

export function RegionFields({ prefix, value, onChange, bad = false, hint }: { prefix: string; value: RegionChoice; onChange: (value: RegionChoice) => void; bad?: boolean; hint?: ReactNode }) {
  const missing = bad ? regionFieldToFix(prefix, value) : null;
  const { country } = value;
  const setCountry = (next: string) => {
    const picked = REGION_COUNTRIES.find((c) => c === next) ?? "";
    onChange({ country: picked, subdivision: picked && Object.hasOwn(REGION_SUBDIVISIONS[picked], value.subdivision) ? value.subdivision : "" });
  };
  return (
    <>
      <Select id={`${prefix}-country`} label="Country" value={country} options={COUNTRY_LABELS} placeholder="Choose a country" onChange={setCountry}
        bad={missing === `${prefix}-country`} error="Choose your country." hint={hint} />
      {country && (
        <Select id={`${prefix}-subdivision`} label={SUBDIVISION_LABEL[country]} value={value.subdivision} options={REGION_SUBDIVISIONS[country]} placeholder="Choose one"
          onChange={(subdivision) => onChange({ country, subdivision })} bad={missing === `${prefix}-subdivision`} error={`Choose your ${SUBDIVISION_LABEL[country].toLowerCase()}.`} />
      )}
    </>
  );
}
