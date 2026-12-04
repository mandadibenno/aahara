// One test over time: every result with its reference range, each linked to the report it came from.
import { Link, useNavigate, useParams } from "react-router";
import { CartesianGrid, ComposedChart, Line, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { compareLatest, testLabel } from "@core/records.ts";
import { useDocuments, useLabResults } from "../lib/hooks.ts";
import { resultText, usableLab } from "../lib/health.ts";
import { historyFor, labKey } from "../lib/records.ts";
import { recordDate, labNum } from "../lib/format.ts";
import { ArrowLeft } from "../components/icons.tsx";
import { Alert, Card, Chip, Empty, Loading } from "../components/ui.tsx";

export function TestHistory() {
  const { key: raw = "" } = useParams();
  const key = decodeURIComponent(raw);
  const nav = useNavigate();
  const labs = useLabResults();
  const docs = useDocuments();
  if (labs.isLoading) return <Loading />;
  if (labs.isError) return <Alert tone="bad">Couldn't load your results. Check your connection and try again.</Alert>;

  const all = historyFor(labs.data ?? [], key);
  const waiting = (labs.data ?? []).filter((l) => labKey(l) === key && !usableLab(l)).length;
  const latest = all[all.length - 1];
  const label = latest ? testLabel(latest.test_code, latest.test_name) : "Test";
  const numeric = all.filter((l) => l.value != null);
  const units = new Set(numeric.map((l) => (l.unit ?? "").toLowerCase().replace(/\s+/g, "")));
  const mixed = units.size > 1;
  const cmp = mixed ? null : compareLatest(numeric);
  const lo = latest?.ref_low != null ? Number(latest.ref_low) : null;
  const hi = latest?.ref_high != null ? Number(latest.ref_high) : null;
  const points = numeric.map((l) => ({ id: l.id, doc: l.document_id, date: l.collected_on, label: recordDate(l.collected_on), value: Number(l.value) }));
  // Fixed axis so the range band is drawn exactly, including a one-sided range.
  const span = [...points.map((p) => p.value), lo, hi].filter((v): v is number => v != null);
  const pad = (Math.max(...span) - Math.min(...span)) * 0.15 || Math.abs(span[0] ?? 1) * 0.1 || 1;
  const yMin = Math.max(0, Math.min(...span) - pad), yMax = Math.max(...span) + pad;
  const round = (n: number) => Number(n.toPrecision(3));
  const docName = (id: string | null) => {
    const d = docs.data?.find((x) => x.id === id);
    return d ? d.lab_name || d.file_name : null;
  };

  return (
    <div className="stack stack-lg">
      <div className="topbar">
        <Link to="/health/records" className="icon-btn" aria-label="Back to records"><ArrowLeft size={18} aria-hidden /></Link>
        <div className="grow"><span className="eyebrow">Test history</span><h1 style={{ fontSize: "1.5rem" }}>{label}</h1>
          {latest && <span className="sub">{all.length} result{all.length === 1 ? "" : "s"} · latest {recordDate(latest.collected_on)}</span>}</div>
      </div>

      {!latest ? (
        <Card><Empty illo="report" title="No results for this test">{waiting ? "Its values are waiting for you to check them on the report." : "Upload a report that includes it."}</Empty></Card>
      ) : (
        <>
          {waiting > 0 && <Alert tone="info">{waiting === 1 ? "One result is" : `${waiting} results are`} waiting for you to check it on its report, so it isn't shown here yet.</Alert>}
          {mixed && <Alert tone="warn" title="Units differ between reports">These results were reported in different units ({[...new Set(numeric.map((l) => l.unit ?? "no unit"))].join(", ")}), so they can't be compared directly. Ask your doctor or lab to convert them.</Alert>}

          {numeric.length >= 2 && !mixed && (
            <Card title="Over time" action={cmp?.direction ? <Chip tone={cmp.direction === "same" ? "" : "warn"}>{cmp.direction === "same" ? "About the same" : `${cmp.change! > 0 ? "+" : ""}${labNum(cmp.change!)} since last`}</Chip> : null}>
              <div style={{ width: "100%", height: 220 }} role="img" aria-label={`${label} results over time: ${points.map((p) => `${p.label} ${p.value}`).join(", ")}`}>
                <ResponsiveContainer>
                  <ComposedChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                    <CartesianGrid stroke="var(--border)" vertical={false} />
                    {(lo != null || hi != null) && <ReferenceArea y1={lo ?? round(yMin)} y2={hi ?? round(yMax)} fill="var(--good)" fillOpacity={0.12} stroke="none" />}
                    <XAxis dataKey="label" tick={{ fill: "var(--muted)", fontSize: 11 }} tickLine={false} axisLine={false} />
                    <YAxis tick={{ fill: "var(--muted)", fontSize: 11 }} tickLine={false} axisLine={false} domain={[round(yMin), round(yMax)]} allowDataOverflow />
                    <Tooltip contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10 }} formatter={(v) => [`${v} ${latest.unit ?? ""}`, label]} />
                    <Line dataKey="value" stroke="var(--chart-1)" strokeWidth={2.5} type="monotone" isAnimationActive={false}
                      dot={{ r: 5, fill: "var(--chart-1)", cursor: "pointer" }} activeDot={{ r: 7, onClick: (_e, p) => { const doc = (p as unknown as { payload: { doc: string | null } }).payload.doc; if (doc) nav(`/health/records/${doc}`); } }} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <p className="xs muted" style={{ marginTop: 6 }}>{lo != null || hi != null ? `Shaded: the range on your latest report (${resultText(latest).range} ${latest.unit ?? ""}). Ranges vary between labs. Tap a point to open its report.` : "No numeric range was printed on your latest report."}</p>
            </Card>
          )}

          <Card title="Every result" className="list">
            {[...all].reverse().map((l) => {
              const body = (
                <>
                  <span className="grow" style={{ minWidth: 0 }}><span className="title" style={{ whiteSpace: "nowrap" }}>{recordDate(l.collected_on)}</span><br />
                    <span className="muted">{docName(l.document_id) ?? "Added by you"}{resultText(l).range ? ` · range ${resultText(l).range}` : ""}{l.corrected ? " · corrected by you" : l.verified_at ? " · confirmed by you" : ""}</span></span>
                  <span className="tnum bold">{l.value != null ? labNum(Number(l.value)) : l.value_text} {l.unit}</span>
                  {l.flag === "high" || l.flag === "low" ? <Chip tone="warn">{l.flag}</Chip> : null}
                </>
              );
              return l.document_id
                ? <Link key={l.id} to={`/health/records/${l.document_id}`} className="list-item list-link small">{body}</Link>
                : <div key={l.id} className="list-item small">{body}</div>;
            })}
          </Card>
          <p className="xs muted">A single result can vary with the lab, time of day and fasting. Talk to your doctor before acting on a change.</p>
        </>
      )}
    </div>
  );
}
