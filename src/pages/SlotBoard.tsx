import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useDB } from "../useStore";
import { fetchStaff, type StaffMember } from "../lib/apiClient";
import type { Order } from "../lib/types";
import { orderLabel } from "../lib/orderLabel";
import { timeLabel } from "./Slots";

// The day's work, slot by slot: who gets what and when, and what to cut for
// each slot. Read-only — approving, assigning and delivering stay on Orders,
// where the payment checks live. Every value comes from the orders themselves
// (delivery_window / scheduled_for / scheduled_until), nothing is configured here.

const inr = (n: number) => "₹" + Number(n || 0).toLocaleString("en-IN");
const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

const DONE = "Delivered";
const NOW = "__now";

type Group = {
  key: string;          // window text, or NOW
  title: string;        // "5–7 PM" or "⚡ Deliver now"
  at: number;           // sort key
  orders: Order[];
};

// Which day and which slot an order belongs to.
function placeOf(o: Order): { day: string; key: string; title: string; at: number } {
  if (o.scheduled_until && o.scheduled_for) {
    const s = new Date(o.scheduled_for), e = new Date(o.scheduled_until);
    return { day: dayKey(s), key: o.delivery_window || hm(s), title: timeLabel(hm(s), hm(e)), at: s.getTime() };
  }
  // "Now" orders, and orders from before slots (or taken while the shop was
  // closed, which carry only scheduled_for): one ASAP group per day, first.
  const at = new Date(o.scheduled_for || o.created_at);
  return { day: dayKey(at), key: NOW, title: "⚡ Deliver now / soonest", at: -1 };
}

function dayName(key: string): string {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const [y, m, d] = key.split("-").map(Number);
  const that = new Date(y, m - 1, d);
  const diff = Math.round((that.getTime() - today.getTime()) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return that.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
}

const itemText = (o: Order) =>
  (o.lines || []).map((l) => `${l.name} × ${l.qty}`).join(", ");

export default function SlotBoard() {
  const db = useDB();
  const [staff, setStaff] = useState<StaffMember[]>([]);
  useEffect(() => { fetchStaff().then(setStaff).catch(() => {}); }, []);
  const staffName = useMemo(() => Object.fromEntries(staff.map((s) => [s.id, s.name])), [staff]);

  const todayKey = dayKey(new Date());
  const [day, setDay] = useState(todayKey);
  const [hideDone, setHideDone] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});

  // Orders that are real work: not drafts, not cancelled.
  const live = useMemo(
    () => (db.orders as Order[]).filter((o) => o.status !== "Draft" && o.status !== "Cancelled"),
    [db.orders]
  );

  // Day tabs: today and the next 6 days always, plus any other day that has
  // orders still to deliver (an old pending order must not hide).
  const dayCounts = useMemo(() => {
    const m = new Map<string, { all: number; todo: number }>();
    for (const o of live) {
      const k = placeOf(o).day;
      const c = m.get(k) ?? { all: 0, todo: 0 };
      c.all++; if (o.status !== DONE) c.todo++;
      m.set(k, c);
    }
    return m;
  }, [live]);

  const tabs = useMemo(() => {
    const keys = new Set<string>();
    const d = new Date();
    for (let i = 0; i < 7; i++) { keys.add(dayKey(d)); d.setDate(d.getDate() + 1); }
    for (const [k, c] of dayCounts) if (c.todo > 0 || k > todayKey) keys.add(k);
    keys.add(day);
    return [...keys].sort();
  }, [dayCounts, todayKey, day]);

  const groups = useMemo(() => {
    const m = new Map<string, Group>();
    for (const o of live) {
      const p = placeOf(o);
      if (p.day !== day) continue;
      if (hideDone && o.status === DONE) continue;
      const g = m.get(p.key) ?? { key: p.key, title: p.title, at: p.at, orders: [] };
      g.orders.push(o);
      m.set(p.key, g);
    }
    for (const g of m.values())
      g.orders.sort((a, b) => Number(a.status === DONE) - Number(b.status === DONE)
        || a.created_at.localeCompare(b.created_at));
    return [...m.values()].sort((a, b) => a.at - b.at);
  }, [live, day, hideDone]);

  const dayOrders = groups.flatMap((g) => g.orders);
  const total = (os: Order[]) => os.reduce((s, o) => s + (o.grand_total || 0), 0);
  const cashToCollect = (os: Order[]) =>
    os.filter((o) => o.payment_method === "Cash" && o.payment_status !== "Paid" && o.status !== DONE)
      .reduce((s, o) => s + (o.grand_total || 0), 0);

  // What to cut for a slot: quantity per item name, and total weight.
  const cutList = (os: Order[]) => {
    const m = new Map<string, { qty: number; kg: number }>();
    for (const o of os) {
      if (o.status === DONE) continue;
      for (const l of o.lines || []) {
        const c = m.get(l.name) ?? { qty: 0, kg: 0 };
        c.qty += l.qty; c.kg += (l.weight_each || 0) * l.qty;
        m.set(l.name, c);
      }
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  };

  const isOpen = (k: string, g: Group) => open[k] ?? g.orders.some((o) => o.status !== DONE);
  const fmtKg = (kg: number) => (kg >= 1 ? `${+kg.toFixed(2)} kg` : `${Math.round(kg * 1000)} g`);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>📋 Slot board</h1>
          <div className="sub">Orders for each delivery slot — what to cut, who to deliver to, and what's left.</div>
        </div>
      </div>

      <div className="sb-days" role="tablist">
        {tabs.map((k) => {
          const c = dayCounts.get(k);
          return (
            <button key={k} role="tab" aria-selected={k === day}
              className={"sb-day" + (k === day ? " on" : "") + (k < todayKey ? " past" : "")}
              onClick={() => setDay(k)}>
              <b>{dayName(k)}</b>
              <span>{c ? `${c.todo} to do${c.all > c.todo ? ` · ${c.all - c.todo} done` : ""}` : "no orders"}</span>
            </button>
          );
        })}
        <input type="date" className="sb-pick" value={day} onChange={(e) => e.target.value && setDay(e.target.value)}
          title="Any other day" aria-label="Pick a day" />
      </div>

      <div className="sb-summary panel">
        <div><span className="k">Orders</span><b>{dayOrders.length}</b></div>
        <div><span className="k">Still to deliver</span><b>{dayOrders.filter((o) => o.status !== DONE).length}</b></div>
        <div><span className="k">New — not approved</span><b>{dayOrders.filter((o) => o.status === "New").length}</b></div>
        <div><span className="k">Order value</span><b>{inr(total(dayOrders))}</b></div>
        <div><span className="k">Cash to collect</span><b>{inr(cashToCollect(dayOrders))}</b></div>
        <label className="sb-hide"><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> Hide delivered</label>
      </div>

      {groups.length === 0 && (
        <div className="panel sb-empty">No orders for {dayName(day).toLowerCase()}{hideDone ? " still to deliver" : ""}.</div>
      )}

      {groups.map((g) => {
        const k = day + "|" + g.key;
        const todo = g.orders.filter((o) => o.status !== DONE).length;
        const cuts = cutList(g.orders);
        const shown = isOpen(k, g);
        return (
          <section key={k} className={"panel sb-slot" + (todo === 0 ? " all-done" : "")}>
            <button className="sb-slot-head" onClick={() => setOpen({ ...open, [k]: !shown })} aria-expanded={shown}>
              <span className="sb-time">{g.key === NOW ? g.title : `🕒 ${g.title}`}</span>
              <span className="sb-count">{g.orders.length} order{g.orders.length === 1 ? "" : "s"}</span>
              <span className={"sb-left" + (todo === 0 ? " ok" : "")}>{todo === 0 ? "✓ all delivered" : `${todo} to deliver`}</span>
              <span className="sb-money">{inr(total(g.orders))}</span>
              <span className="sb-caret">{shown ? "▾" : "▸"}</span>
            </button>

            {shown && (
              <>
                {cuts.length > 0 && (
                  <div className="sb-cut">
                    <b>✂ To cut &amp; pack:</b>
                    {cuts.map(([name, c]) => (
                      <span key={name} className="sb-chip">{name} × {c.qty}{c.kg > 0 ? ` (${fmtKg(c.kg)})` : ""}</span>
                    ))}
                  </div>
                )}
                <div className="sb-orders">
                  {g.orders.map((o) => (
                    <div key={o.id} className={"sb-order" + (o.status === DONE ? " done" : "")}>
                      <div className="sb-o-top">
                        <Link to={`/orders/${o.id}`} className="sb-code">{orderLabel(o)}</Link>
                        <span className={"pill " + o.status.replace(/[\/ ].*/, "")}>{o.status}</span>
                        <span className={"pill " + o.payment_status}>{o.payment_method} · {o.payment_status}</span>
                        <span className="sb-total">{inr(o.grand_total)}</span>
                      </div>
                      <div className="sb-who">
                        <b>{o.customer_name || "Customer"}</b>
                        {o.customer_phone && <a href={`tel:${o.customer_phone}`}> 📞 {o.customer_phone}</a>}
                      </div>
                      {(o.area || o.address) && <div className="sb-addr">📍 {[o.area, o.address].filter(Boolean).join(" — ")}</div>}
                      <div className="sb-items">🥩 {itemText(o) || "—"}</div>
                      {o.instructions && <div className="sb-note">📝 {o.instructions}</div>}
                      <div className="sb-rider">
                        🛵 {o.assigned_to ? (staffName[o.assigned_to] || "Assigned") : <span className="sb-warn">No rider yet</span>}
                        <Link to={`/orders/${o.id}`} className="sb-open">Open →</Link>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
        );
      })}
    </>
  );
}
