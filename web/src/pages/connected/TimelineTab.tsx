import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Pencil } from "lucide-react";
import { addDays, zonedToUtc } from "@core/time.ts";
import { supabase } from "../../lib/supabase.ts";
import { useProfile, useUserId } from "../../lib/hooks.ts";
import { shortDate } from "../../lib/format.ts";
import { usePlaces, usePlaceTime, useVisits } from "../../lib/connected.ts";
import type { Visit } from "../../lib/connected.ts";
import { useToday } from "../Today.tsx";
import { Button, Card, Empty, Field, Segmented, Sheet, useToast } from "../../components/ui.tsx";
import { KIND } from "./PlacesTab.tsx";

type Range = "day" | "week" | "month";
const toLocalInput = (iso: string) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
/** Compact duration for tight rows: 8h 23m. */
const dur = (m: number) => { const x = Math.max(0, Math.round(m)); const h = Math.floor(x / 60); return h ? `${h}h${x % 60 ? ` ${x % 60}m` : ""}` : `${x}m`; };
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

export function TimelineTab() {
  const today = useToday();
  const { data: profile } = useProfile();
  const tz = profile?.timezone ?? "Asia/Kolkata";
  const [range, setRange] = useState<Range>("day");
  const [anchor, setAnchor] = useState(today);
  const span = range === "day" ? 1 : range === "week" ? 7 : 30;
  const start = range === "day" ? anchor : addDays(anchor, -(span - 1));
  const fromIso = zonedToUtc(start, "00:00", tz).toISOString();
  const toIso = zonedToUtc(addDays(anchor, 1), "00:00", tz).toISOString();
  const visits = useVisits(fromIso, toIso);
  const totals = usePlaceTime(fromIso, toIso);
  const [edit, setEdit] = useState<Visit | "new" | null>(null);
  const max = Math.max(1, ...(totals.data ?? []).map((t) => Number(t.minutes)));

  return (
    <div className="stack stack-lg">
      <div className="row between nowrap">
        <Segmented label="Range" value={range} onChange={setRange} options={[{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }]} />
        <div className="row nowrap" style={{ ["--gap" as string]: "var(--s-1)" }}>
          <button className="icon-btn" aria-label="Earlier" onClick={() => setAnchor(addDays(anchor, -span))}><ChevronLeft size={18} aria-hidden /></button>
          <button className="icon-btn" aria-label="Later" disabled={anchor >= today} onClick={() => setAnchor(addDays(anchor, span) > today ? today : addDays(anchor, span))}><ChevronRight size={18} aria-hidden /></button>
        </div>
      </div>
      <p className="small muted" style={{ marginTop: "calc(-1 * var(--s-2))" }}>{range === "day" ? (anchor === today ? "Today" : shortDate(anchor)) : `${shortDate(start)} – ${shortDate(anchor)}`}</p>

      {(totals.data?.length ?? 0) > 0 && (
        <Card title="Time spent">
          <div className="stack" style={{ ["--gap" as string]: "var(--s-3)" }}>
            {totals.data!.map((t) => (
              <div key={t.place_id} className="stack" style={{ ["--gap" as string]: "var(--s-1)", ["--c" as string]: KIND[t.kind].color }}>
                <div className="row between small"><span className="bold">{t.name}</span><span className="muted tnum">{dur(Number(t.minutes))} · {t.visits} visit{Number(t.visits) === 1 ? "" : "s"}</span></div>
                <div className="meter"><span style={{ width: `${(Number(t.minutes) / max) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {range === "day" && (
        <Card title="Timeline" action={<Button size="sm" variant="ghost" onClick={() => setEdit("new")}>Add visit</Button>}>
          {visits.data?.length ? (
            <ol className="timeline">
              {visits.data.map((v) => {
                const k = KIND[v.places?.kind ?? "custom"];
                const mins = (Date.parse(v.departed_at ?? new Date().toISOString()) - Date.parse(v.arrived_at)) / 60_000;
                return (
                  <li key={v.id} style={{ ["--c" as string]: k.color }}>
                    <span className="tile-icon"><k.icon size={16} aria-hidden /></span>
                    <div className="grow">
                      <div className="bold">{v.places?.name ?? "Place"}</div>
                      <div className="small muted tnum">{time(v.arrived_at)} – {v.departed_at ? time(v.departed_at) : "now"} · {dur(mins)}</div>
                      {(v.corrected || v.source !== "geofence" || v.note) && <div className="xs faint">{v.note ?? (v.corrected ? "Corrected by you" : v.source === "manual" ? "Checked in by hand" : "From camera")}</div>}
                    </div>
                    <button className="icon-btn" aria-label="Correct this visit" onClick={() => setEdit(v)}><Pencil size={16} aria-hidden /></button>
                  </li>
                );
              })}
            </ol>
          ) : <Empty illo="calendar" title="No visits recorded">Visits appear when you arrive at your saved places.</Empty>}
        </Card>
      )}

      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit === "new" ? "Add a visit" : "Correct visit"}>
        {edit && <VisitEditor visit={edit === "new" ? null : edit} day={anchor} onDone={() => setEdit(null)} />}
      </Sheet>
    </div>
  );
}

function VisitEditor({ visit, day, onDone }: { visit: Visit | null; day: string; onDone: () => void }) {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const places = usePlaces();
  const [placeId, setPlaceId] = useState(visit?.place_id ?? places.data?.[0]?.id ?? "");
  const [from, setFrom] = useState(visit ? toLocalInput(visit.arrived_at) : `${day}T09:00`);
  const [to, setTo] = useState(visit?.departed_at ? toLocalInput(visit.departed_at) : visit ? "" : `${day}T10:00`);
  const valid = useMemo(() => !!placeId && !!from && (!to || to > from), [placeId, from, to]);

  async function save() {
    const row = { arrived_at: new Date(from).toISOString(), departed_at: to ? new Date(to).toISOString() : null };
    const { error } = visit
      ? await supabase.from("place_visits").update({ ...row, corrected: true }).eq("id", visit.id)
      : await supabase.from("place_visits").insert({ ...row, user_id: uid, place_id: placeId, source: "manual" });
    if (error) return toast(error.message);
    void qc.invalidateQueries({ queryKey: ["visits"] });
    void qc.invalidateQueries({ queryKey: ["place_time"] });
    onDone();
  }
  async function remove() {
    if (!visit || !confirm("Delete this visit?")) return;
    await supabase.from("place_visits").delete().eq("id", visit.id);
    void qc.invalidateQueries({ queryKey: ["visits"] });
    void qc.invalidateQueries({ queryKey: ["place_time"] });
    onDone();
  }
  return (
    <div className="stack">
      {!visit && (
        <Field label="Place">{(id) => (
          <select id={id} className="input" value={placeId} onChange={(e) => setPlaceId(e.target.value)}>
            {(places.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}</Field>
      )}
      <Field label="Arrived">{(id) => <input id={id} type="datetime-local" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
      <Field label="Left" hint="Leave empty if you're still there.">{(id) => <input id={id} type="datetime-local" className="input" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
      <div className="row">
        <Button className="grow" disabled={!valid} onClick={save}>Save</Button>
        {visit && <Button variant="danger" onClick={remove}>Delete</Button>}
      </div>
    </div>
  );
}
