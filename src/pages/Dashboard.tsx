import { Link } from "react-router-dom";
import { useDB } from "../useStore";
import type { Order } from "../lib/types";
import { orderLabel } from "../lib/orderLabel";

// A money figure wants its paise dropped and its thousands grouped; a count
// wants no rupee sign at all. Kept apart so a card cannot show "₹12" when it
// means twelve orders.
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const num = (n: number) => n.toLocaleString("en-IN");

const isSameDay = (iso: string | null | undefined, day: string) =>
  !!iso && new Date(iso).toDateString() === day;

/// What was actually sold, with the shop's own costs taken back out.
///
/// grand_total is what the customer pays, and it carries the delivery, packing
/// and platform fees. Those are not margin — delivery in particular is paid
/// straight back out to the rider — so reading grand_total as income reads the
/// rider's wages as profit.
const goods = (o: Order) => o.subtotal - o.discount;

export default function Dashboard() {
  const db = useDB();
  const today = new Date().toDateString();

  // "Draft" is a website cart the customer never confirmed on WhatsApp. It is
  // not a sale and not work — counting it inflates both revenue and the queue.
  const real = db.orders.filter((o) => o.status !== "Draft");

  const delivered = real.filter((o) => o.status === "Delivered");
  const cancelled = real.filter((o) => o.status === "Cancelled");
  const live = real.filter(
    (o) => o.status !== "Delivered" && o.status !== "Cancelled"
  );

  // ── Earned, not promised ────────────────────────────────────────────────
  //
  // The old card added up every order that had not been cancelled and called it
  // "Revenue (all)". That counted the mutton still on the block and the order
  // in the rider's hand, so the figure the shop ran its day on was part takings
  // and part hope. Earned means delivered, and nothing else.
  const earned = delivered.reduce((s, o) => s + o.grand_total, 0);
  const earnedGoods = delivered.reduce((s, o) => s + goods(o), 0);
  const inFlight = live.reduce((s, o) => s + o.grand_total, 0);
  const lost = cancelled.reduce((s, o) => s + o.grand_total, 0);

  // ── Today ───────────────────────────────────────────────────────────────
  //
  // Money is dated by the day it was handed over, not the day it was ordered:
  // an 11pm pre-order delivered at 7am belongs to the morning's takings. How
  // many orders came in today is a different question and gets its own card.
  const takenToday = real.filter((o) => isSameDay(o.created_at, today));
  const liveToday = takenToday.filter((o) => o.status !== "Cancelled");
  const deliveredToday = delivered.filter((o) =>
    isSameDay(o.delivered_at ?? o.created_at, today)
  );
  const earnedToday = deliveredToday.reduce((s, o) => s + o.grand_total, 0);

  // ── Still owed ──────────────────────────────────────────────────────────
  //
  // Delivered and not paid for. There is no payment gateway: a UPI order is
  // marked paid when the shop sees the credit in the bank app, so a delivered
  // unpaid order is real money outstanding and belongs on the front page.
  const unpaid = delivered.filter((o) => o.payment_status !== "Paid");
  const owed = unpaid.reduce((s, o) => s + o.grand_total, 0);

  // Claimed but unconfirmed UPI payments — somebody has to check the bank app.
  const toVerify = real.filter(
    (o) => o.payment_method === "UPI" && o.payment_status === "Pending"
  ).length;

  const avg = delivered.length ? earned / delivered.length : 0;

  // Fees, out of the earned orders only.
  const fees = delivered.reduce(
    (a, o) => ({
      delivery: a.delivery + o.delivery_fee,
      packing: a.packing + o.packing_fee,
      platform: a.platform + o.platform_fee,
      discount: a.discount + o.discount,
    }),
    { delivery: 0, packing: 0, platform: 0, discount: 0 }
  );

  // Cancellation rate against orders that reached a conclusion. Orders still in
  // the shop have not had their chance to be cancelled, so counting them in the
  // denominator flatters the number.
  const concluded = delivered.length + cancelled.length;
  const cancelRate = concluded ? (cancelled.length / concluded) * 100 : 0;

  // Best sellers, cancelled orders excluded — nobody ate those.
  const counts: Record<string, number> = {};
  [...delivered, ...live].forEach((o) =>
    o.lines.forEach((l) => (counts[l.name] = (counts[l.name] || 0) + l.qty))
  );
  const top = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  // Why orders die. Worth knowing whether it is stock, distance or the shop.
  const why: Record<string, number> = {};
  cancelled.forEach((o) => {
    const k = (o.cancel_reason || "no reason recorded").trim();
    why[k] = (why[k] || 0) + 1;
  });
  const whyRows = Object.entries(why).sort((a, b) => b[1] - a[1]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Dashboard</h1>
          <div className="sub">KPHB Phase 4 · live overview</div>
        </div>
      </div>

      <h2 className="dash-h">Today</h2>
      <div className="cards">
        <div className="card">
          <div className="k">Earned today</div>
          <div className="v acc">{inr(earnedToday)}</div>
          <div className="note">{num(deliveredToday.length)} delivered</div>
        </div>
        <div className="card">
          <div className="k">Orders taken</div>
          <div className="v">{num(liveToday.length)}</div>
          <div className="note">
            {takenToday.length - liveToday.length > 0
              ? num(takenToday.length - liveToday.length) + " cancelled"
              : "none cancelled"}
          </div>
        </div>
        <div className="card">
          <div className="k">In the shop now</div>
          <div className="v acc">{num(live.length)}</div>
          <div className="note">{inr(inFlight)} not yet delivered</div>
        </div>
        <div className="card">
          <div className="k">To verify</div>
          <div className="v">{num(toVerify)}</div>
          <div className="note">UPI said paid, unconfirmed</div>
        </div>
      </div>

      <h2 className="dash-h">Money</h2>
      <div className="cards">
        <div className="card">
          <div className="k">Earned · delivered</div>
          <div className="v acc">{inr(earned)}</div>
          <div className="note">
            {num(delivered.length)} orders · cancelled excluded
          </div>
        </div>
        <div className="card">
          <div className="k">Goods sold</div>
          <div className="v">{inr(earnedGoods)}</div>
          <div className="note">after discounts, before fees</div>
        </div>
        <div className="card">
          <div className="k">Still to collect</div>
          <div className="v">{inr(owed)}</div>
          <div className="note">{num(unpaid.length)} delivered, unpaid</div>
        </div>
        <div className="card">
          <div className="k">Average order</div>
          <div className="v">{inr(avg)}</div>
          <div className="note">delivered orders</div>
        </div>
      </div>

      <div className="panel">
        <h2>Where the money came from</h2>
        <table>
          <tbody>
            <tr>
              <td>Goods, after discounts</td>
              <td className="r"><b>{inr(earnedGoods)}</b></td>
            </tr>
            <tr>
              <td className="muted">Discounts given</td>
              <td className="r muted">−{inr(fees.discount)}</td>
            </tr>
            <tr>
              <td>Delivery charged</td>
              <td className="r">{inr(fees.delivery)}</td>
            </tr>
            <tr>
              <td>Packing charged</td>
              <td className="r">{inr(fees.packing)}</td>
            </tr>
            <tr>
              <td>Platform fee</td>
              <td className="r">{inr(fees.platform)}</td>
            </tr>
            <tr className="tot">
              <td><b>Collected from customers</b></td>
              <td className="r"><b>{inr(earned)}</b></td>
            </tr>
          </tbody>
        </table>
        <p className="muted" style={{ marginTop: 8, fontSize: 12 }}>
          Delivered orders only. Delivery and packing are charged to cover a
          cost, so they are not margin — goods sold is the line that matters.
        </p>
      </div>

      <div className="panel">
        <h2>Cancelled</h2>
        {cancelled.length === 0 ? (
          <p className="muted">Nothing cancelled. Good.</p>
        ) : (
          <>
            <p>
              <b>{num(cancelled.length)}</b> cancelled · <b>{inr(lost)}</b> of
              orders lost · <b>{cancelRate.toFixed(1)}%</b> of concluded orders
            </p>
            <table>
              <thead>
                <tr><th>Reason</th><th className="r">Orders</th></tr>
              </thead>
              <tbody>
                {whyRows.map(([reason, n]) => (
                  <tr key={reason}>
                    <td>{reason}</td>
                    <td className="r">{num(n)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>

      <div className="panel">
        <h2>Recent orders</h2>
        {real.length === 0 ? (
          <p className="muted">
            No orders yet. Create one from <b>New Order</b> — type in a WhatsApp
            order to get started.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>#</th><th>Customer</th><th>Items</th>
                <th className="r">Total</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {real.slice(0, 8).map((o) => (
                <tr key={o.id}>
                  <td><Link to={"/orders/" + o.id}>{orderLabel(o)}</Link></td>
                  <td>{o.customer_name}</td>
                  <td className="muted">{o.lines.length} item(s)</td>
                  <td className="r">{inr(o.grand_total)}</td>
                  <td>
                    <span className={"pill " + o.status.replace(/[/ ].*/, "")}>
                      {o.status}
                    </span>
                    {o.status === "Cancelled" && o.cancel_reason && (
                      <div className="why-cancelled" title={o.cancel_reason}>
                        {o.cancel_reason}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="panel">
        <h2>Selling best</h2>
        {top.length === 0 ? (
          <p className="muted">Nothing sold yet.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Item</th><th className="r">Qty</th></tr>
            </thead>
            <tbody>
              {top.map(([name, qty]) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td className="r">
                    {qty % 1 === 0 ? num(qty) : qty.toFixed(1)}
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
