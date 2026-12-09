/* One diagram of the unified journey: nine stages left to right, each marking its event (E), decision (D) and CRM
   update (U) and owning team; the five loops are drawn as arrows back. Server component, plain SVG. */

export type DiagramStage = { key: string; name: string; team: string; color: string; e: string; d: string; u: string; n: number };

const W = 128;
const GAP = 14;
const X0 = 24;
const Y = 150;
const H = 176;
const cx = (i: number) => X0 + i * (W + GAP) + W / 2;

type Loop = { code: string; from: number; to: number; side: "top" | "bottom"; lift: number; label: string; color: string; handoff?: boolean };
const LOOPS: Loop[] = [
  { code: "L1", from: 3, to: 1, side: "top", lift: 52, label: "L1 · rejected / lost → nurture (M5)", color: "#5C2F8C" },
  { code: "L2", from: 6, to: 2, side: "top", lift: 108, label: "L2 · P1 or 3rd complaint → service hold pauses Sales & Marketing (V4)", color: "#b91c1c", handoff: true },
  { code: "L5", from: 7, to: 7, side: "top", lift: 52, label: "L5 · lapsed Care → win-back", color: "#a16207" },
  { code: "L3", from: 5, to: 2, side: "bottom", lift: 56, label: "L3 · healthy customer, new need → Sales opportunity (S5)", color: "#31318C", handoff: true },
  { code: "L4", from: 8, to: 0, side: "bottom", lift: 112, label: "L4 · promoter → referral ask → trusted lead", color: "#3F9A96", handoff: true },
];

function loopPath(l: Loop) {
  const yEdge = l.side === "top" ? Y : Y + H;
  const dir = l.side === "top" ? -1 : 1;
  if (l.from === l.to) {
    const x = cx(l.from);
    return `M ${x + 22} ${yEdge} C ${x + 40} ${yEdge + dir * l.lift}, ${x - 40} ${yEdge + dir * l.lift}, ${x - 22} ${yEdge}`;
  }
  const x1 = cx(l.from);
  const x2 = cx(l.to);
  const yc = yEdge + dir * l.lift;
  return `M ${x1} ${yEdge} C ${x1} ${yc}, ${x2} ${yc}, ${x2} ${yEdge}`;
}

function labelPos(l: Loop) {
  const yEdge = l.side === "top" ? Y : Y + H;
  const dir = l.side === "top" ? -1 : 1;
  const x = (cx(l.from) + cx(l.to)) / 2;
  return { x, y: yEdge + dir * (l.lift * 0.75) + (dir === -1 ? -4 : 12) };
}

function wrap(text: string, max = 19) {
  const words = text.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > max && cur) {
      lines.push(cur);
      cur = w;
    } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 2);
}

export function JourneyDiagram({ stages, selected }: { stages: DiagramStage[]; selected?: string }) {
  const width = X0 * 2 + stages.length * W + (stages.length - 1) * GAP;
  const height = Y + H + 150;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full min-w-[1000px]" role="img" aria-label="Unified customer journey: nine stages with five feedback loops">
      <defs>
        {["#5C2F8C", "#31318C", "#3F9A96", "#a16207", "#b91c1c", "#64748b"].map((c) => (
          <marker key={c} id={`ah${c.slice(1)}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill={c} />
          </marker>
        ))}
      </defs>

      {/* Team lanes along the top */}
      {[
        { team: "Marketing", from: 0, to: 1, color: "#5C2F8C" },
        { team: "Sales", from: 2, to: 3, color: "#31318C" },
        { team: "Service (+ Sales for growth)", from: 4, to: 8, color: "#3F9A96" },
      ].map((b) => (
        <g key={b.team}>
          <rect x={cx(b.from) - W / 2} y={Y - 16} width={cx(b.to) - cx(b.from) + W} height={4} rx={2} fill={b.color} opacity={0.5} />
        </g>
      ))}

      {/* Loops */}
      {LOOPS.map((l) => {
        const p = labelPos(l);
        return (
          <g key={l.code}>
            <path d={loopPath(l)} fill="none" stroke={l.color} strokeWidth={l.handoff ? 2.2 : 1.6} strokeDasharray={l.handoff ? undefined : "5 4"} markerEnd={`url(#ah${l.color.slice(1)})`} />
            <text x={p.x} y={p.y} textAnchor="middle" fontSize="10.5" fontWeight={600} fill={l.color}>{l.label}</text>
          </g>
        );
      })}

      {/* Forward arrows */}
      {stages.slice(0, -1).map((s, i) => (
        <line key={s.key} x1={X0 + i * (W + GAP) + W} y1={Y + 34} x2={X0 + (i + 1) * (W + GAP) - 2} y2={Y + 34} stroke="#64748b" strokeWidth={1.5} markerEnd="url(#ah64748b)" />
      ))}

      {/* Stages */}
      {stages.map((s, i) => {
        const x = X0 + i * (W + GAP);
        const on = s.key === selected;
        const rows: [string, string][] = [["E", s.e], ["D", s.d], ["U", s.u]];
        return (
          <a key={s.key} href={on ? "?" : `?stage=${s.key}`}>
            <rect x={x} y={Y} width={W} height={H} rx={10} fill="#fff" stroke={s.color} strokeWidth={on ? 3 : 1.5} />
            <rect x={x} y={Y} width={W} height={22} rx={10} fill={s.color} />
            <rect x={x} y={Y + 12} width={W} height={10} fill={s.color} />
            <text x={x + 8} y={Y + 15} fontSize="9.5" fontWeight={700} fill="#fff">{i + 1} · {s.team.toUpperCase()}</text>
            <text x={x + 8} y={Y + 40} fontSize="13" fontWeight={700} fill="#1e1b4b">{s.name}</text>
            <text x={x + W - 8} y={Y + 40} fontSize="11" fontWeight={700} textAnchor="end" fill={s.color}>{s.n}</text>
            {rows.map(([k, v], r) => (
              <g key={k}>
                {k === "D" ? (
                  <rect x={x + 8} y={Y + 52 + r * 40} width={11} height={11} transform={`rotate(45 ${x + 13.5} ${Y + 57.5 + r * 40})`} fill="#fef3c7" stroke="#b45309" />
                ) : (
                  <rect x={x + 8} y={Y + 52 + r * 40} width={12} height={12} rx={k === "U" ? 6 : 2} fill={k === "U" ? "#ccfbf1" : "#ede9fe"} stroke={k === "U" ? "#0f766e" : "#5C2F8C"} />
                )}
                <text x={x + 14} y={Y + 61 + r * 40} fontSize="8" fontWeight={700} textAnchor="middle" fill="#1e1b4b">{k}</text>
                {wrap(v).map((line, j) => (
                  <text key={j} x={x + 25} y={Y + 61 + r * 40 + j * 12} fontSize="9" fill="#334155">{line}</text>
                ))}
              </g>
            ))}
          </a>
        );
      })}

      {/* Legend */}
      <g transform={`translate(${X0}, 18)`} fontSize="10.5" fill="#334155">
        <rect width={12} height={12} rx={2} fill="#ede9fe" stroke="#5C2F8C" /><text x={18} y={10}>E = event</text>
        <rect x={92} y={1} width={10} height={10} transform="rotate(45 97 6)" fill="#fef3c7" stroke="#b45309" /><text x={110} y={10}>D = decision</text>
        <rect x={200} width={12} height={12} rx={6} fill="#ccfbf1" stroke="#0f766e" /><text x={218} y={10}>U = customer data updated in the CRM</text>
        <line x1={460} y1={6} x2={500} y2={6} stroke="#b91c1c" strokeWidth={2.2} /><text x={506} y={10}>solid loop = cross-team hand-off (service → sales / marketing)</text>
        <line x1={840} y1={6} x2={880} y2={6} stroke="#5C2F8C" strokeWidth={1.6} strokeDasharray="5 4" /><text x={886} y={10}>dashed = loop within a journey</text>
        <text x={0} y={30} fill="#64748b">Number on each stage = customers in it now · click a stage to list them</text>
      </g>
    </svg>
  );
}
