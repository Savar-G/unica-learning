import { planAgreement, type PlanAction } from "@/lib/plan-agreement";
import "./plan-agreement.css";

export function PlanAgreement({ action, className }: { action: PlanAction; className?: string }) {
  const { lead, terms, and, notice, end } = planAgreement(action);
  const link = ({ text, href }: { text: string; href: string }) => <a href={href} target="_blank" rel="noopener">{text}</a>;
  return <p className={className ? `plan-agree ${className}` : "plan-agree"}>{lead}{link(terms)}{and}{link(notice)}{end}</p>;
}
