// The fit checks of the harness: the form of each question, and the templates that hold it. They use the function of the bank.
import { canonicalJson } from "../hash";
import type { Answer, Face } from "../contract";
import { needsOf, oversizedEquationAnswer, type Needs } from "../layout/template-needs";
import { fitProblem, supportsGraphTemplate, tokensOf, type PageTemplate } from "../layout/templates";
import type { Shape } from "../shapes";
import { formsOf } from "../shapes/shape";
import { maxOf } from "./shape-checks";
import type { Limits, Rows } from "./shape-registration";

/** A question as the fit check sees it: `form` is where its blanks stand. */
export interface Formed { face: Face; answer: Answer; form: string; needs: Needs }

const formOf = (face: Face): string => tokensOf(face).reduce((form, t) => form + ("blank" in t ? "_" : "t"), face.kind === "column" ? face.kind : `${face.kind} `);
export const formed = (face: Face, answer: Answer): Formed => ({ face, answer, form: formOf(face), needs: needsOf(face, answer) });

interface Space { limits: Limits; json: string }

/** The fit checks of one shape in one run of the harness. Each result is found one time. */
export class FitChecks {
  private readonly known = new Map<string, boolean>();
  private readonly knownForms = new Map<string, ReadonlyMap<string, readonly Formed[]>>();
  private readonly knownAnswerFit = new Map<string, boolean>();

  constructor(private readonly shape: Shape, private readonly tell: (detail: string) => null) {}

  /** The fit check of the bank, for all questions of one form and size. */
  fits(template: PageTemplate, { face, answer, form, needs }: Formed): boolean {
    const measured = template.holds["characters in an answer"] === undefined ? needs : needsOf(face, answer, template.holds);
    const key = `${template.id} ${form} ${Object.values(measured).join()}`;
    const known = this.known.get(key);
    if (known !== undefined) return known;
    const fits = supportsGraphTemplate(template, this.shape.id) && fitProblem(template, face, answer) === null;
    this.known.set(key, fits);
    return fits;
  }

  fitsRow(template: PageTemplate, space: Space): boolean {
    const forms = [...this.forms(space).values()].flat();
    if (!forms.every(one => this.fits(template, one))) return false;
    const capacity = template.holds["characters in an answer"];
    if (capacity === undefined || !template.faces.includes("equation")) return true;
    const key = `${capacity} ${space.json}`;
    const known = this.knownAnswerFit.get(key);
    if (known !== undefined) return known;
    const fits = !oversizedEquationAnswer(template, this.shape, space.limits);
    this.knownAnswerFit.set(key, fits);
    return fits;
  }

  /** The widest question of each form of some limits, as the shape says it. */
  forms({ limits, json }: Space): ReadonlyMap<string, readonly Formed[]> {
    const known = this.knownForms.get(json);
    if (known) return known;
    const found = new Map<string, Formed[]>();
    for (const { question, answer } of formsOf(this.shape, limits)) {
      const one = formed(this.shape.face(question), answer);
      const candidates = found.get(one.form) ?? [];
      if (candidates.some(candidate => canonicalJson(candidate) === canonicalJson(one))) {
        this.tell(`the forms of ${json} have "${one.form}" twice`);
      }
      found.set(one.form, [...candidates, one]);
    }
    if (found.size === 0) this.tell(`the forms of ${json} are none, so the size of its questions is not known`);
    this.knownForms.set(json, found);
    return found;
  }

  /** A question has one of the forms of its limits, and is no larger than the widest one of that form. */
  check({ rows, form, needs }: { rows: Rows; form: string; needs: Needs }, space: Space, at: () => string): void {
    const gave = () => `${at()} gave ${JSON.stringify(rows)}`;
    const candidates = this.forms(space).get(form);
    if (!candidates) return void this.tell(`${gave()}, and the form "${form}" is not one of the forms of ${space.json}`);
    const widest = maxOf(candidates.map(candidate => candidate.needs));
    // With one form, the worst case is the widest question, and its own checks say so.
    const large = this.shape.forms && Object.keys(needs).find((name) => !(needs[name] <= widest[name]));
    if (large) this.tell(`${gave()}, which needs ${needs[large]} ${large}, and the widest of its form ${widest[large]}`);
  }
}
