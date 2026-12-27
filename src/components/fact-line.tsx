import { Fragment, type ReactNode } from "react";

export function FactLine({ items }: { items: readonly ReactNode[] }) {
  const shown = items.filter((item) => item !== null && item !== undefined && item !== false && item !== "");
  return <span className="fact-line">{shown.map((item, i) => <Fragment key={i}>{i > 0 && " "}<span>{item}</span></Fragment>)}</span>;
}
