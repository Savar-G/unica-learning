import type { ReactNode } from "react";
import "./admin-fold.css";

export function Fold({ title, hint, id, open = false, children }: { title: ReactNode; hint?: ReactNode; id?: string; open?: boolean; children: ReactNode }) {
  return <details className="adm-fold" id={id} open={open || undefined}>
    <summary><span className="adm-fold-title">{title}</span>{hint && <span className="adm-fold-hint">{hint}</span>}</summary>
    <div className="adm-fold-body">{children}</div>
  </details>;
}
