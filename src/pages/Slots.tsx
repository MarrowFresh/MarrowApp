import { useCallback, useEffect, useState } from "react";
import { adminApi, slotsApi, type DeliverySlot, type SlotOption } from "../lib/apiClient";

// Admin → Delivery slots (migration 038).
//
// Customers choose when to get their order: "Now" or one of these slots, today
// or on a later day (that is pre-booking). Everything here is read by the
// website checkout and the WhatsApp order summary straight away. With no slot
// switched on, customers aren't asked at all — every order is "now", as before.

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// Offered once, when the shop has no slots yet: the times agreed with the owner.
// They are saved as ordinary slots and can be edited or deleted like any other.
const SUGGESTED: Array<Pick<DeliverySlot, "start_time" | "end_time">> = [
  { start_time: "07:00", end_time: "09:00" },
  { start_time: "09:00", end_time: "11:00" },
  { start_time: "11:00", end_time: "13:00" },
  { start_time: "17:00", end_time: "19:00" },
  { start_time: "19:00", end_time: "21:00" },
];

const hhmm = (t: string) => (t || "").slice(0, 5);

/// "5–7 PM", "11 AM–1 PM" — the same wording customers see.
export function timeLabel(start: string, end: string): string {
  const parse = (t: string) => {
    const [h, m] = hhmm(t).split(":").map(Number);
    return { h: h || 0, m: m || 0 };
  };
  const fmt = ({ h, m }: { h: number; m: number }) =>
    `${h % 12 === 0 ? 12 : h % 12}${m ? ":" + String(m).padStart(2, "0") : ""}`;
  const suf = ({ h }: { h: number }) => (h < 12 ? "AM" : "PM");
  const a = parse(start), b = parse(end);
  return suf(a) === suf(b) ? `${fmt(a)}–${fmt(b)} ${suf(b)}` : `${fmt(a)} ${suf(a)}–${fmt(b)} ${suf(b)}`;
}

const daysText = (d: number[] | null) =>
  !d || d.length === 0 || d.length === 7 ? "Every day" : d.slice().sort().map((x) => DAY_NAMES[x]).join(", ");

type Draft = { name: string; start_time: string; end_time: string; days: number[]; capacity: string; cutoff_minutes: string };
const blank = (): Draft => ({ name: "", start_time: "17:00", end_time: "19:00", days: [], capacity: "10", cutoff_minutes: "60" });
const toDraft = (s: DeliverySlot): Draft => ({
  name: s.name || "", start_time: hhmm(s.start_time), end_time: hhmm(s.end_time),
  days: s.days || [], capacity: String(s.capacity), cutoff_minutes: String(s.cutoff_minutes),
});

/// What is wrong with a slot before it is sent, in the shop's words.
function problem(d: Draft): string | null {
  if (!d.start_time || !d.end_time) return "Give the slot a start and an end time.";
  if (d.end_time <= d.start_time) return "The slot has to end after it starts.";
  const cap = Number(d.capacity);
  if (!Number.isInteger(cap) || cap < 1 || cap > 1000) return "Orders per slot should be a whole number from 1 to 1000.";
  const cut = Number(d.cutoff_minutes);
  if (!Number.isInteger(cut) || cut < 0 || cut > 1440) return "Stop taking orders 0 to 1440 minutes before the slot.";
  return null;
}

const body = (d: Draft) => ({
  name: d.name.trim(),
  start_time: d.start_time,
  end_time: d.end_time,
  days: d.days,
  capacity: Number(d.capacity),
  cutoff_minutes: Number(d.cutoff_minutes),
});

function DayPicker({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  const every = value.length === 0 || value.length === 7;
  return (
    <div className="sl-days">
      <button type="button" className={"sl-day" + (every ? " sel" : "")} onClick={() => onChange([])}>Every day</button>
      {DAY_NAMES.map((n, i) => {
        const on = !every && value.includes(i);
        return (
          <button key={n} type="button" className={"sl-day" + (on ? " sel" : "")}
            onClick={() => {
              const base = every ? [] : value;
              const next = on ? base.filter((x) => x !== i) : [...base, i];
              onChange(next.length === 7 ? [] : next);
            }}>{n}</button>
        );
      })}
    </div>
  );
}

function SlotForm({ draft, set }: { draft: Draft; set: (p: Partial<Draft>) => void }) {
  return (
    <>
      <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
        <div><label>From</label>
          <input type="time" value={draft.start_time} onChange={(e) => set({ start_time: e.target.value })} /></div>
        <div><label>To</label>
          <input type="time" value={draft.end_time} onChange={(e) => set({ end_time: e.target.value })} /></div>
        <div><label>Orders per slot</label>
          <input type="number" min={1} style={{ width: 90 }} value={draft.capacity}
            onChange={(e) => set({ capacity: e.target.value })} /></div>
        <div><label>Stop orders before (min)</label>
          <input type="number" min={0} step={15} style={{ width: 110 }} value={draft.cutoff_minutes}
            onChange={(e) => set({ cutoff_minutes: e.target.value })} /></div>
        <div style={{ flex: 1, minWidth: 140 }}><label>Name (optional)</label>
          <input style={{ width: "100%" }} value={draft.name} placeholder="Evening"
            onChange={(e) => set({ name: e.target.value })} /></div>
      </div>
      <label style={{ marginTop: 10 }}>Days</label>
      <DayPicker value={draft.days} onChange={(days) => set({ days })} />
      {draft.start_time && draft.end_time && draft.end_time > draft.start_time && (
        <div className="muted" style={{ marginTop: 8, fontSize: 13 }}>
          Customers see <b>{timeLabel(draft.start_time, draft.end_time)}</b> · {daysText(draft.days)} ·
          ordering closes {Number(draft.cutoff_minutes) || 0} min before {timeLabel(draft.start_time, draft.end_time).split("–")[0]}
          {" "}· up to {draft.capacity || "?"} orders
        </div>
      )}
    </>
  );
}

export default function Slots() {
  const [slots, setSlots] = useState<DeliverySlot[]>([]);
  const [preview, setPreview] = useState<SlotOption[]>([]);
  const [settings, setSettings] = useState({ instant_max_km: "", booking_days: "", instant_eta_text: "" });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(blank());
  const [editId, setEditId] = useState<string | null>(null);
  const [edit, setEdit] = useState<Draft>(blank());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, s] = await Promise.all([slotsApi.list(), adminApi.getSettings()]);
      setSlots(r.slots || []);
      setPreview(r.preview || []);
      if (s) setSettings({
        instant_max_km: s.instant_max_km ?? "",
        booking_days: s.booking_days ?? "",
        instant_eta_text: s.instant_eta_text ?? "",
      });
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true); setErr(null); setOk(null);
    try { await fn(); setOk(done); await load(); return true; }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); return false; }
    finally { setBusy(false); }
  };

  const migrated = settings.booking_days !== "" || slots.length > 0;
  const anyOn = slots.some((s) => s.active);

  const saveSettings = () => {
    const km = Number(settings.instant_max_km), days = Number(settings.booking_days);
    if (!Number.isFinite(km) || km < 0) return setErr("Instant distance should be 0 or more km.");
    if (!Number.isInteger(days) || days < 1 || days > 14) return setErr("Days customers can book should be 1 to 14.");
    if (!settings.instant_eta_text.trim()) return setErr("Write what “Now” promises, e.g. 40–50 min.");
    run(() => slotsApi.saveSettings({
      instant_max_km: km, booking_days: days, instant_eta_text: settings.instant_eta_text.trim(),
    }), "Saved — customers see this now.");
  };

  const add = async () => {
    const p = problem(draft);
    if (p) return setErr(p);
    if (await run(() => slotsApi.create({ ...body(draft), sort_order: slots.length + 1 } as never),
      `Added ${timeLabel(draft.start_time, draft.end_time)}.`)) setDraft(blank());
  };

  const addSuggested = () => run(async () => {
    let i = slots.length;
    for (const s of SUGGESTED)
      await slotsApi.create({ ...s, days: [], capacity: 10, cutoff_minutes: 60, sort_order: ++i } as never);
  }, "Added 5 slots: 7–9 AM, 9–11 AM, 11 AM–1 PM, 5–7 PM, 7–9 PM.");

  const saveEdit = async (id: string) => {
    const p = problem(edit);
    if (p) return setErr(p);
    if (await run(() => slotsApi.update(id, body(edit) as never), "Slot saved.")) setEditId(null);
  };

  const toggle = (s: DeliverySlot) =>
    run(() => slotsApi.update(s.id, { active: !s.active }),
      s.active ? `${timeLabel(s.start_time, s.end_time)} switched off — customers no longer see it.`
               : `${timeLabel(s.start_time, s.end_time)} switched on.`);

  const remove = (s: DeliverySlot) => {
    if (!window.confirm(`Delete the ${timeLabel(s.start_time, s.end_time)} slot?\n\nIf it has upcoming orders you'll be asked to switch it off instead.`)) return;
    run(() => slotsApi.remove(s.id), "Slot deleted.");
  };

  // Today's and tomorrow's bookings per slot, from what customers would see.
  const usage = (slotId: string) => preview.filter((p) => p.slot_id === slotId).slice(0, 3);

  if (loading && slots.length === 0 && !err) return <div className="panel">Loading…</div>;

  return (
    <>
      <div className="page-head">
        <div><h1>Delivery slots</h1>
          <div className="sub">When customers can get their order — “Now” or a slot, today or a later day (pre-booking). Same on the website and WhatsApp.</div></div>
      </div>

      {err && <div className="panel" style={{ borderColor: "#f5c6c0" }}><span style={{ color: "#c0392b" }}>{err}</span></div>}
      {ok && <div className="pk-warn pk-ok" style={{ marginBottom: 14 }}>{ok}</div>}

      {!anyOn && migrated && (
        <div className="panel sl-off">
          <b>Slots are off.</b> Customers aren't asked when — every order is delivered now (or at opening time when the shop is closed).
          Add a slot below, or start with the suggested ones.
          {slots.length === 0 && (
            <div style={{ marginTop: 10 }}>
              <button className="btn accent" disabled={busy} onClick={addSuggested}>
                ＋ Add suggested slots (7–9 AM, 9–11 AM, 11 AM–1 PM, 5–7 PM, 7–9 PM)
              </button>
            </div>
          )}
        </div>
      )}

      <div className="panel">
        <h2>How customers choose</h2>
        <div className="row" style={{ flexWrap: "wrap", gap: 16 }}>
          <div><label>“Now” offered up to (road km)</label>
            <input type="number" step="0.5" min={0} style={{ width: 110 }} value={settings.instant_max_km}
              onChange={(e) => setSettings({ ...settings, instant_max_km: e.target.value })} />
            <div className="muted" style={{ fontSize: 12 }}>Further away: slots only. 0 = slots only for everyone.</div></div>
          <div><label>Days customers can book</label>
            <input type="number" min={1} max={14} style={{ width: 90 }} value={settings.booking_days}
              onChange={(e) => setSettings({ ...settings, booking_days: e.target.value })} />
            <div className="muted" style={{ fontSize: 12 }}>1 = today only, 3 = today + 2 days.</div></div>
          <div><label>“Now” delivery time</label>
            <input style={{ width: 130 }} value={settings.instant_eta_text} placeholder="40–50 min"
              onChange={(e) => setSettings({ ...settings, instant_eta_text: e.target.value })} />
            <div className="muted" style={{ fontSize: 12 }}>Shown as “Now (40–50 min)”.</div></div>
          <div style={{ alignSelf: "center" }}>
            <button className="btn primary" disabled={busy} onClick={saveSettings}>Save</button></div>
        </div>
        <div className="muted" style={{ marginTop: 8, fontSize: 12.5 }}>
          “Now” is only offered while the shop is open (Settings → Opening hours). When closed, customers pick a slot.
        </div>
      </div>

      <div className="panel">
        <h2>Add a slot</h2>
        <SlotForm draft={draft} set={(p) => setDraft({ ...draft, ...p })} />
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn primary" disabled={busy} onClick={add}>{busy ? "Saving…" : "＋ Add slot"}</button>
        </div>
      </div>

      <div className="panel">
        <h2>Slots ({slots.length})</h2>
        {slots.length === 0 ? <div className="muted">No slots yet.</div> : (
          <table>
            <thead><tr><th>Slot</th><th>Days</th><th>Orders / slot</th><th>Ordering closes</th><th>Booked</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {slots.map((s) => editId === s.id ? (
                <tr key={s.id}><td colSpan={7}>
                  <SlotForm draft={edit} set={(p) => setEdit({ ...edit, ...p })} />
                  <div className="row" style={{ marginTop: 10, gap: 8 }}>
                    <button className="btn primary sm" disabled={busy} onClick={() => saveEdit(s.id)}>Save</button>
                    <button className="btn ghost sm" disabled={busy} onClick={() => setEditId(null)}>Cancel</button>
                  </div>
                </td></tr>
              ) : (
                <tr key={s.id} style={s.active ? undefined : { opacity: 0.55 }}>
                  <td><b>{timeLabel(s.start_time, s.end_time)}</b>{s.name ? <div className="muted">{s.name}</div> : null}</td>
                  <td>{daysText(s.days)}</td>
                  <td>{s.capacity}</td>
                  <td>{s.cutoff_minutes} min before</td>
                  <td className="muted" style={{ fontSize: 12.5 }}>
                    {s.active ? usage(s.id).map((u) => (
                      <div key={u.id}>
                        {u.label.split(",")[0]}: {u.left != null ? `${s.capacity - u.left}/${s.capacity}` : "—"}
                        {!u.available && u.reason ? ` · ${u.reason.toLowerCase()}` : ""}
                      </div>
                    )) : "—"}
                  </td>
                  <td>
                    <button className={"btn sm " + (s.active ? "accent" : "ghost")} disabled={busy} onClick={() => toggle(s)}>
                      {s.active ? "On" : "Off"}</button>
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="btn sm ghost" disabled={busy} onClick={() => { setEditId(s.id); setEdit(toDraft(s)); }}>✎ Edit</button>{" "}
                    <button className="btn sm ghost" disabled={busy} onClick={() => remove(s)}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
