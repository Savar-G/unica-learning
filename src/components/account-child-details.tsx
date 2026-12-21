import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReactNode } from "react";
import { ChildNameForm } from "@/components/account-child-name";
import { ChildRegionForm } from "@/components/account-child-region";
import { LearningSummary } from "@/components/learning";
import { ParentIcon } from "@/components/parent-icons";
import { ListRow, ParentCard, StatusTag } from "@/components/parent-ui";
import { regionLabel } from "@/lib/assessment-v2-attempt/regions";
import { gradeLabel } from "@/lib/assessment/grades";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import type { Database } from "@/lib/database";
import { childRegion, type ChildRegionFacts } from "@/lib/child-region";
import { fromRow, LEARNING_COLUMNS, learningPath, type LearningRow } from "@/lib/learning-style";
import "./account-child-details.css";

export type SettingsKid = { id: string; first_name: string; grade: number } & ChildRegionFacts & LearningRow;

export async function childRows(db: SupabaseClient<Database>): Promise<SettingsKid[] | null> {
  const { data: kids, error } = await db.from("children").select(`id, first_name, grade, province, country, subdivision, ${LEARNING_COLUMNS}`).order("created_at").order("id");
  return error || !kids ? null : kids;
}

export const childFacts = (kid: SettingsKid): string => {
  const region = childRegion(kid);
  return region ? `${gradeLabel(kid.grade)} · ${region.subdivision}` : gradeLabel(kid.grade);
};

function EditRow({ title, meta, children }: { title: string; meta: ReactNode; children: ReactNode }) {
  return (
    <details className="acd-edit">
      <summary className="pd-row" data-lead="none">
        <span className="pd-row-text"><span className="pd-row-title">{title}</span><span className="pd-row-meta">{meta}</span></span>
        <ParentIcon name="chevron" size={16} className="pd-row-chev" />
      </summary>
      <div className="acd-edit-body">{children}</div>
    </details>
  );
}

export function ChildDetailsView({ kids, snapshot }: { kids: SettingsKid[]; snapshot: string }) {
  if (!kids.length) return null;
  return (
    <>
      {kids.map((kid) => {
        const answers = fromRow(kid);
        const region = childRegion(kid);
        const name = kid.first_name;
        return (
          <ParentCard key={kid.id} title={name} labelledBy={`acd-${kid.id}`} className="acd-child">
            <div className="pd-rows">
              <EditRow title={`First name: ${name}`} meta="The next workbook prints the new name. A workbook we already made keeps the old one.">
                <ChildNameForm childId={kid.id} name={name} />
              </EditRow>
              <ListRow title={`School grade: ${gradeLabel(kid.grade)}`} meta={<>To change {name}&apos;s grade, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>. A new grade changes where {name}&apos;s workbooks start.</>} />
              <EditRow title={region ? `Where ${name} lives: ${regionLabel(region)}` : `Where ${name} lives`} meta="Country and province or territory.">
                <ChildRegionForm childId={kid.id} region={region} snapshot={snapshot} />
              </EditRow>
              <ListRow title={`How ${name} learns`} meta={answers ? `Change how ${name} learns` : <>No answers yet. Tell us how {name} learns.</>}
                status={answers ? undefined : <StatusTag tone="neutral">Optional</StatusTag>} href={learningPath(kid.id)} />
            </div>
            {answers && <div className="acd-learn"><LearningSummary answers={answers} /></div>}
          </ParentCard>
        );
      })}
    </>
  );
}

export function ChildDetailsUnavailable() {
  return <p role="alert" className="acct-alert">We could not load your children&apos;s details. Reload the page.</p>;
}
