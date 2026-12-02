import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Briefcase, Crosshair, Dumbbell, Home as HomeIcon, LogIn, LogOut, MapPin, Plus, ShoppingCart } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { supabase } from "../../lib/supabase.ts";
import { useConsents, useUserId } from "../../lib/hooks.ts";
import { contextCall, usePlaces, useUserContext } from "../../lib/connected.ts";
import type { Place, PlaceKind } from "../../lib/connected.ts";
import { Alert, Button, Card, Empty, Field, Segmented, Sheet, useToast } from "../../components/ui.tsx";

export const KIND: Record<PlaceKind, { label: string; icon: LucideIcon; color: string }> = {
  home: { label: "Home", icon: HomeIcon, color: "var(--c-fibre)" },
  office: { label: "Office", icon: Briefcase, color: "var(--c-water)" },
  gym: { label: "Gym", icon: Dumbbell, color: "var(--c-move)" },
  supermarket: { label: "Market", icon: ShoppingCart, color: "var(--accent)" },
  custom: { label: "Other", icon: MapPin, color: "var(--c-sleep)" },
};

interface Draft { id?: string; name: string; kind: PlaceKind; lat: number | null; lng: number | null; radius_m: number }
const empty: Draft = { name: "", kind: "home", lat: null, lng: null, radius_m: 150 };

export function PlacesTab() {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const places = usePlaces();
  const ctx = useUserContext();
  const consents = useConsents();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function consent() {
    await supabase.rpc("set_consent", { p_kind: "location_tracking", p_granted: true });
    void qc.invalidateQueries({ queryKey: ["consents"] });
  }
  async function check(p: Place, action: "check_in" | "check_out") {
    setBusy(p.id);
    try {
      await contextCall(action, { place_id: p.id });
      void qc.invalidateQueries({ queryKey: ["user_context"] });
      void qc.invalidateQueries({ queryKey: ["visits"] });
      toast(action === "check_in" ? `Checked in at ${p.name}.` : `Checked out of ${p.name}.`);
    } catch (e) { toast((e as Error).message); } finally { setBusy(null); }
  }

  return (
    <div className="stack stack-lg">
      {consents.data && !consents.data.location_tracking && (
        <Alert tone="info" title="Let Ojas use your places">
          <p>Arrivals and departures at places you save switch Office, Gym and Home mode automatically. Your place history is visible only to you.</p>
          <div style={{ marginTop: "var(--s-3)" }}><Button size="sm" onClick={consent}>Allow place tracking</Button></div>
        </Alert>
      )}

      <div className="row between">
        <h2>Saved places</h2>
        <Button size="sm" onClick={() => setDraft({ ...empty })}><Plus size={16} aria-hidden /> Add</Button>
      </div>

      {places.data?.length === 0 ? (
        <Card><Empty illo="calendar" title="Add Home, Office and Gym">Mark each place on the map. The Android app notices when you arrive and leave.</Empty></Card>
      ) : (
        <Card className="list" style={{ padding: "var(--s-1) var(--s-5)" }}>
          {(places.data ?? []).map((p) => {
            const k = KIND[p.kind];
            const here = ctx.data?.place_id === p.id && ctx.data.mode !== "away";
            return (
              <div key={p.id} className="list-item">
                <span className="tile-icon" style={{ ["--c" as string]: k.color }}><k.icon size={18} aria-hidden /></span>
                <button type="button" className="grow plain" onClick={() => setDraft({ ...p })}>
                  <span className="title">{p.name}</span>
                  <span className="xs muted" style={{ display: "block" }}>{k.label} · {p.radius_m} m{here ? " · You're here" : ""}</span>
                </button>
                <button type="button" className="icon-btn" disabled={busy === p.id} aria-label={here ? `Check out of ${p.name}` : `Check in at ${p.name}`} onClick={() => check(p, here ? "check_out" : "check_in")}>
                  {here ? <LogOut size={18} aria-hidden /> : <LogIn size={18} aria-hidden />}
                </button>
              </div>
            );
          })}
        </Card>
      )}
      <p className="xs muted">Automatic arrivals need the Ojas Android app with location set to "Allow all the time". You can also check in and out here.</p>

      <Sheet open={!!draft} onClose={() => setDraft(null)} title={draft?.id ? "Edit place" : "New place"}>
        {draft && <PlaceEditor draft={draft} onDone={() => { setDraft(null); void qc.invalidateQueries({ queryKey: ["places"] }); }} uid={uid} />}
      </Sheet>
    </div>
  );
}

function PlaceEditor({ draft, onDone, uid }: { draft: Draft; onDone: () => void; uid: string }) {
  const toast = useToast();
  const [d, setD] = useState<Draft>(draft);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const circle = useRef<L.Circle | null>(null);

  // Map: tap to move the centre; the circle shows the boundary.
  useEffect(() => {
    if (!mapEl.current || map.current) return;
    const m = L.map(mapEl.current, { zoomControl: true, attributionControl: true }).setView([d.lat ?? 17.385, d.lng ?? 78.4867], d.lat ? 16 : 11);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(m);
    m.on("click", (e: L.LeafletMouseEvent) => setD((x) => ({ ...x, lat: +e.latlng.lat.toFixed(6), lng: +e.latlng.lng.toFixed(6) })));
    map.current = m;
    return () => { m.remove(); map.current = null; circle.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const m = map.current;
    if (!m || d.lat == null || d.lng == null) return;
    if (!circle.current) circle.current = L.circle([d.lat, d.lng], { radius: d.radius_m, color: "#1f5c4a", weight: 2, fillColor: "#f2b65a", fillOpacity: 0.2 }).addTo(m);
    circle.current.setLatLng([d.lat, d.lng]).setRadius(d.radius_m);
    m.fitBounds(circle.current.getBounds(), { padding: [24, 24], maxZoom: 17 });
  }, [d.lat, d.lng, d.radius_m]);

  function locate() {
    if (!navigator.geolocation) return toast("This browser can't share location.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => { setD((x) => ({ ...x, lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6) })); setLocating(false); },
      () => { toast("Couldn't get your location. Tap the map instead."); setLocating(false); },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }
  async function save() {
    if (!d.name.trim() || d.lat == null || d.lng == null) return toast("Add a name and set the location.");
    setSaving(true);
    const row = { name: d.name.trim().slice(0, 40), kind: d.kind, lat: d.lat, lng: d.lng, radius_m: d.radius_m };
    const { error } = d.id ? await supabase.from("places").update(row).eq("id", d.id) : await supabase.from("places").insert({ ...row, user_id: uid });
    setSaving(false);
    if (error) return toast(error.message);
    void contextCall("seed_rules").catch(() => {});
    onDone();
  }
  async function remove() {
    if (!d.id || !confirm(`Delete ${d.name}? Its visit history is deleted too.`)) return;
    await supabase.from("places").delete().eq("id", d.id);
    onDone();
  }

  return (
    <div className="stack">
      <Field label="Name">{(id) => <input id={id} className="input" value={d.name} maxLength={40} placeholder="e.g. Office" onChange={(e) => setD({ ...d, name: e.target.value })} />}</Field>
      <div><span className="label small bold" style={{ display: "block", marginBottom: "var(--s-2)" }}>Type</span>
        <Segmented label="Type" value={d.kind} onChange={(kind) => setD({ ...d, kind, name: d.name || KIND[kind].label })} options={(Object.keys(KIND) as PlaceKind[]).map((k) => ({ value: k, label: KIND[k].label }))} /></div>
      <div ref={mapEl} className="map" role="application" aria-label="Map: tap to set the place" />
      <div className="row between">
        <Button size="sm" variant="secondary" onClick={locate} loading={locating}><Crosshair size={16} aria-hidden /> Use my current location</Button>
        <span className="xs muted tnum">{d.lat != null ? `${d.lat.toFixed(4)}, ${d.lng?.toFixed(4)}` : "Tap the map"}</span>
      </div>
      <Field label={`Boundary: ${d.radius_m} m`} hint="Bigger is more reliable indoors; 150–250 m suits most homes and offices.">
        {(id) => <input id={id} type="range" min={75} max={2000} step={25} value={d.radius_m} onChange={(e) => setD({ ...d, radius_m: Number(e.target.value) })} className="range" />}
      </Field>
      <div className="row">
        <Button className="grow" onClick={save} loading={saving}>Save place</Button>
        {d.id && <Button variant="danger" onClick={remove}>Delete</Button>}
      </div>
    </div>
  );
}
