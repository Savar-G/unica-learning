import "./learning.css";
import { INTERESTS, INTEREST_MAX, INTEREST_QUESTION, type Interest } from "@/lib/learning-style";

export function InterestPicker({ selected, onChange }: { selected: Interest[]; onChange: (value: Interest[]) => void }) {
  return (
    <fieldset className="lrn-q">
      <legend>{INTEREST_QUESTION} <span>Optional. Choose up to 3. Some word problems in your child&apos;s books will use them.</span></legend>
      <div className="lrn-picks">
        {INTERESTS.map(({ id, label }) => {
          const checked = selected.includes(id);
          return (
            <label key={id} className="lrn-pick is-small">
              <input type="checkbox" checked={checked} disabled={!checked && selected.length >= INTEREST_MAX}
                onChange={() => onChange(checked ? selected.filter((item) => item !== id) : [...selected, id])} />
              {label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
