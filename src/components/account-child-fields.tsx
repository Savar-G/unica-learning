"use client";

import type { ReactNode } from "react";
import { Field, described } from "@/components/account";
import { InterestPicker } from "@/components/interest-picker";
import { PUBLIC_GRADES, type ChildInput } from "@/lib/account";
import { gradeLabel, gradeShort } from "@/lib/assessment/grades";
import { interestPickerOpen } from "@/lib/learning-style";
import { CURRICULA, type CurriculumId } from "@/lib/signup";

export function ChildFields({ prefix, value, onChange, bad, badProvince, region }: { prefix: string; value: ChildInput; onChange: (c: ChildInput) => void; bad?: boolean; badProvince?: boolean; region?: ReactNode }) {
  return (
    <>
      <Field id={`${prefix}-first`} label="Child's first name" bad={bad} error="Enter your child's first name.">
        <input id={`${prefix}-first`} autoComplete="off" value={value.firstName} maxLength={60} onChange={(e) => onChange({ ...value, firstName: e.target.value })} aria-invalid={!!bad} aria-describedby={described(`${prefix}-first`, bad)} />
      </Field>
      <div className="fld">
        <span className="lbl" id={`${prefix}-grade`}>School grade</span>
        <div className="seg" role="radiogroup" aria-labelledby={`${prefix}-grade`}>
          {PUBLIC_GRADES.map((g) => (
            <label key={g} title={gradeLabel(g)}><input type="radio" name={`${prefix}-grade`} checked={value.grade === g} onChange={() => onChange({ ...value, grade: g })} aria-label={gradeLabel(g)} />{gradeShort(g)}</label>
          ))}
        </div>
      </div>
      {region ?? <Field id={`${prefix}-province`} label="School location" bad={badProvince} error="Choose a location." hint="For a child learning at home, choose where you live.">
        <select
          id={`${prefix}-province`}
          value={value.province}
          onChange={(e) => onChange({ ...value, province: e.target.value as CurriculumId })}
          aria-invalid={!!badProvince}
          aria-describedby={described(`${prefix}-province`, badProvince, true)}
        >
          {!value.province && <option value="" disabled>Choose a location</option>}
          {(Object.keys(CURRICULA) as CurriculumId[]).map((k) => <option key={k} value={k}>{k === "other" ? "United States, other or unsure" : CURRICULA[k]}</option>)}
        </select>
      </Field>}
      {interestPickerOpen() && <InterestPicker selected={value.interests ?? []} onChange={(interests) => onChange({ ...value, interests })} />}
    </>
  );
}
