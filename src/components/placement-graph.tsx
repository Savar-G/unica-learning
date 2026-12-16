// The graph of a placement graph-reading question (Level 9 bank v2), drawn from the shared graph description that the
// printed workbook also uses (src/lib/workbook-v2/graph-spec.ts). Static: the child reads it and types the answer below;
// nothing on it moves or takes input. A screen reader hears the graph in words, and on the child's screen it can then read
// the height of each curve across the grid from a table, the way a sighted child reads it from the picture.
import { useId } from "react";
import { PICTURE, graphPicture, graphTable, type GraphSpec } from "@/lib/workbook-v2/graph-spec";
import "./placement-graph.css";

function GraphTable({ spec }: { spec: GraphSpec }) {
  const { curves, rows } = graphTable(spec);
  if (!curves.length) return null;
  return <div className="pv2-sr" data-part="table">
    <table>
      <caption>The same graph as a table: y for each x on the grid</caption>
      <thead><tr><th scope="col">x</th>{curves.map(name => <th key={name} scope="col">{name}, y</th>)}</tr></thead>
      <tbody>{rows.map(({ x, heights }) => <tr key={x}>
        <th scope="row">{x}</th>{heights.map((height, i) => <td key={i}>{height}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

/** `inline` keeps the markup valid inside a sentence or a table cell of the report, so it leaves out the table. */
export function PlacementGraph({ spec, description, inline }: { spec: GraphSpec; description: string; inline?: boolean }) {
  const Frame = inline ? "span" : "figure";
  const picture = graphPicture(spec);
  const clip = `pv2-graph-${useId().replace(/[^\w-]/g, "")}`;
  const { plot } = picture;
  return (
    <Frame className="pv2-graph" data-part="graph">
      <svg viewBox={`0 0 ${picture.width} ${picture.height}`} role="img" aria-label={description} focusable="false">
        <defs>
          <clipPath id={clip}><rect x={plot.x} y={plot.y} width={plot.w} height={plot.h} /></clipPath>
        </defs>
        <g data-part="grid">
          {picture.rules.map((r, i) => (
            <line key={i} x1={r.x1} y1={r.y1} x2={r.x2} y2={r.y2} className={r.axis ? "pv2-graph-axis" : "pv2-graph-rule"}
              strokeWidth={r.axis ? PICTURE.axis : PICTURE.rule} data-axis={r.axis ? "" : undefined} />
          ))}
        </g>
        <g clipPath={`url(#${clip})`} data-part="curves">
          {picture.curves.map((c, i) => (
            <path key={i} d={c.d} className="pv2-graph-curve" data-kind={c.kind} strokeWidth={PICTURE.curve} fill="none" />
          ))}
        </g>
        <g data-part="points">
          {picture.points.map((p, i) => (
            <g key={i}>
              <circle cx={p.cx} cy={p.cy} r={PICTURE.point} className="pv2-graph-point" />
              {p.label && <text x={p.cx + 8} y={p.cy - 8} className="pv2-graph-label" fontSize={PICTURE.label}>{p.label}</text>}
            </g>
          ))}
        </g>
        <g data-part="labels" aria-hidden="true">
          {picture.labels.map((l, i) => (
            <text key={i} x={l.x} y={l.y} textAnchor={l.anchor} className="pv2-graph-number" fontSize={PICTURE.label}>{l.text}</text>
          ))}
        </g>
      </svg>
      {!inline && <GraphTable spec={spec} />}
    </Frame>
  );
}
