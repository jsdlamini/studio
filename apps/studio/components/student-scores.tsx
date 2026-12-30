import { formatCa, toPercent } from "@/lib/assessment-ca";

export type StudentScoresData = {
  items: { id: number; kind: string; title: string; maxMarks: number; score: number | null; capped: { most: number; counts: number } | null }[];
  ca: number | null;
  rule: string | null;
  final?: { mark: number; result: string; rule: string } | null;
};

const right = { textAlign: "right", fontVariantNumeric: "tabular-nums" } as const;

/** What a student sees of their own marks: each mark, then its percentage. */
export default function StudentScores({ data }: { data: StudentScoresData }) {
  const row = (s: StudentScoresData["items"][number]) => (
    <tr key={s.id}>
      <td>
        {s.title}
        {s.capped && s.score != null && s.capped.counts < (toPercent(s.score, s.maxMarks) as number) ? <><br /><small>Counts as {formatCa(s.capped.counts)}%, the most it can</small></> : null}
      </td>
      <td style={right}>{s.score == null ? "—" : `${s.score} / ${s.maxMarks}`}</td>
      <td style={right}>{s.score == null ? "" : `${formatCa(toPercent(s.score, s.maxMarks) as number)}%`}</td>
    </tr>
  );
  return (
    <>
      <div className="studio-scores-scroll">
        <table className="studio-scores-table">
          <thead><tr><th>Item</th><th style={right}>Mark</th><th style={right}>Percentage</th></tr></thead>
          <tbody>
            {data.items.filter((i) => i.kind !== "exam").map(row)}
            {data.ca != null ? (
              <tr>
                <td style={{ fontWeight: 700 }}>Continuous Assessment (CA)</td>
                <td />
                <td style={{ ...right, fontWeight: 700 }}>{formatCa(data.ca)}%</td>
              </tr>
            ) : null}
            {data.items.filter((i) => i.kind === "exam").map(row)}
            {data.final ? <tr><td style={{ fontWeight: 700 }}>Final mark: {data.final.result}</td><td /><td style={{ ...right, fontWeight: 700 }}>{formatCa(data.final.mark)}%</td></tr> : null}
            {!data.items.length && data.ca == null ? <tr><td colSpan={3}>No marks have been released for this group yet.</td></tr> : null}
          </tbody>
        </table>
      </div>
      {data.ca != null && data.rule ? <p className="text-sm text-muted-foreground">How CA is worked out: {data.rule}</p> : null}
      {data.final ? <p className="text-sm text-muted-foreground">How the final mark is worked out: {data.final.rule}</p> : null}
    </>
  );
}
