import { useEffect, useState } from "react";
import { adminApi } from "../lib/apiClient";
import { useResource } from "../lib/useResource";
import ShopHours from "../components/ShopHours";

// Shop settings — read from and written to the database, so a change here takes
// effect immediately for the website AND the WhatsApp bot. (These used to save to
// this browser's localStorage only, which is why edits never changed anything.)
type Row = Record<string, any>;

// Mirrors PricingService.FeeForDistance so the preview matches what a customer
// is actually charged. Kept deliberately tiny — the backend stays authoritative.
function feeAt(km: number, s: Row): string {
  const baseKm = Number(s.base_delivery_km) || 3;
  const baseFee = Number(s.base_delivery_fee) || 0;
  const perKm = Number(s.per_km_fee) || 0;
  const maxKm = Number(s.max_delivery_km) || 0;

  if (maxKm > 0 && km > maxKm) return "not delivered";
  const fee = km <= baseKm || perKm <= 0 ? baseFee : baseFee + Math.ceil(km - baseKm) * perKm;
  return "₹" + fee.toLocaleString("en-IN");
}

// "06:00" → "6 am" — same wording the WhatsApp bot uses (ClockLabel).
function clock(hhmm?: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || "");
  if (!m) return hhmm || "";
  const H = Number(m[1]), M = Number(m[2]);
  const h = H % 12 === 0 ? 12 : H % 12;
  return M === 0 ? `${h} ${H < 12 ? "am" : "pm"}` : `${h}:${m[2]} ${H < 12 ? "am" : "pm"}`;
}

// WhatsApp's *bold* and _italic_, for the preview.
function waHtml(t: string) {
  return t.split("\n").map((line, i) => (
    <div key={i} style={{ minHeight: "1.3em" }}>
      {line.split(/(\*[^*\n]+\*|_[^_\n]+_)/g).map((p, j) =>
        p.startsWith("*") && p.endsWith("*") && p.length > 2 ? <b key={j}>{p.slice(1, -1)}</b>
        : p.startsWith("_") && p.endsWith("_") && p.length > 2 ? <i key={j}>{p.slice(1, -1)}</i>
        : <span key={j}>{p}</span>)}
    </div>
  ));
}

// The picture-and-button message a customer gets when they say "Hi".
function WelcomePanel({ s, set }: { s: Row; set: (p: Row) => void }) {
  const hours = `${clock(s.open_time)} – ${clock(s.close_time)}`;
  const eta = String(s.instant_eta_text || "").trim() || "40–50 min";
  const text = String(s.wa_welcome_text || "");
  const filled = text
    .replace(/\{name\}/gi, "Ravi")
    .replace(/\{hours\}/gi, hours)
    .replace(/\{eta\}/gi, eta).trim();
  const img = String(s.wa_welcome_image_url || "").trim();
  const button = String(s.wa_welcome_button || "").trim() || "Order now";
  const [imgOk, setImgOk] = useState(true);
  useEffect(() => setImgOk(true), [img]);
  const badExt = img && !/^https:\/\/.+\.(jpe?g|png)(\?.*)?$/i.test(img);

  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <h2>WhatsApp welcome</h2>
      <p className="muted" style={{ fontSize: 12, marginTop: -4 }}>
        Sent when a customer says <b>Hi</b>: this picture and message with a button that opens the website,
        then the menu. Leave the message empty to send only the menu.
      </p>
      <div className="row" style={{ gap: 20, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 320px", minWidth: 280 }}>
          <label>Picture (web address of a .jpg or .png)</label>
          <input style={{ width: "100%" }} value={s.wa_welcome_image_url ?? ""}
            placeholder="https://app.marrowfresh.com/wa/welcome.png"
            onChange={(e) => set({ wa_welcome_image_url: e.target.value })} />
          {badExt && <p style={{ color: "#c0392b", fontSize: 12, marginTop: 4 }}>
            Must start with https:// and end in .jpg or .png — WhatsApp shows no other kind.</p>}
          {img && !badExt && !imgOk && <p style={{ color: "#c0392b", fontSize: 12, marginTop: 4 }}>
            This picture doesn't open — check the address.</p>}

          <label style={{ marginTop: 10 }}>Message</label>
          <textarea rows={9} style={{ width: "100%" }} value={text}
            onChange={(e) => set({ wa_welcome_text: e.target.value })} />
          <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            Filled in automatically: <code>{"{name}"}</code> customer's name ·{" "}
            <code>{"{hours}"}</code> opening hours ({hours}) · <code>{"{eta}"}</code> delivery time ({eta}).
            <br /><code>*bold*</code> and <code>_italic_</code> work as in WhatsApp.
          </p>

          <label style={{ marginTop: 10 }}>Button (max 20 letters)</label>
          <input maxLength={20} value={s.wa_welcome_button ?? ""} placeholder="🛒 Order now"
            onChange={(e) => set({ wa_welcome_button: e.target.value })} />
          <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>Opens marrowfresh.com/products.</p>
        </div>

        <div className="wa-prev">
          <div className="wa-prev-cap">Preview</div>
          {filled ? (
            <div className="wa-bub">
              {img && !badExt && imgOk && (
                <img src={img} alt="" onError={() => setImgOk(false)} />
              )}
              <div className="wa-tx">{waHtml(filled)}</div>
              <div className="wa-btn">↗ {button}</div>
            </div>
          ) : (
            <div className="muted" style={{ fontSize: 13 }}>No welcome — customers get only the menu.</div>
          )}
          {filled && <div className="wa-bub wa-menu">
            <div className="wa-tx"><b>Marrow Fresh 🥩</b><br />Or choose from the menu — order here in WhatsApp,
              track an order or talk to us.</div>
            <div className="wa-btn">☰ Menu</div>
          </div>}
        </div>
      </div>
    </div>
  );
}

// Ready-made replies for admin → Chats and Telegram, and the closing line.
const KINDS: Record<string, string> = {
  text: "Message",
  location: "📍 With Send-location button",
  qr: "📲 UPI QR (asks for amount)",
};

function ChatRepliesPanel({ s, set }: { s: Row; set: (p: Row) => void }) {
  const list: Row[] = Array.isArray(s.chat_templates) ? s.chat_templates : [];
  const put = (next: Row[]) => set({ chat_templates: next });
  const edit = (i: number, patch: Row) => put(list.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    put(next);
  };
  const remove = (i: number) => {
    if (confirm(`Delete the reply "${list[i].title || "untitled"}"?`)) put(list.filter((_, j) => j !== i));
  };
  const add = () => put([...list, { key: "", title: "", kind: "text", text: "" }]);

  const keys = list.map((t) => String(t.key || "").trim().toLowerCase());
  const keyProblem = (k: string, i: number) =>
    !/^[a-z0-9]{2,15}$/.test(k) ? "2–15 small letters/numbers, no spaces"
    : keys.indexOf(k) !== i ? "already used" : "";

  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <h2>Chat replies</h2>
      <p className="muted" style={{ fontSize: 12, marginTop: -4 }}>
        Ready-made replies in <b>Chats</b> (tap one) and in <b>Telegram</b> (reply to a customer's message with the
        Telegram word, e.g. <code>loc</code> or <code>placed 412 239</code>; send <code>?</code> to list them).
        In the message: <code>__</code> = a blank you fill in · <code>{"{name}"}</code> customer's first name ·{" "}
        <code>{"{eta}"}</code> delivery time · <code>{"{hours}"}</code> opening hours · <code>{"{km}"}</code> delivery
        distance · <code>{"{amount}"}</code> QR amount.
      </p>

      <label>Every reply ends with</label>
      <textarea rows={2} style={{ width: "100%", maxWidth: 420 }} value={s.chat_signature ?? ""}
        placeholder={"Thanks,\nMarrow Fresh 🥩"} maxLength={120}
        onChange={(e) => set({ chat_signature: e.target.value })} />

      <div className="cr-list">
        {list.map((t, i) => {
          const k = String(t.key || "").trim().toLowerCase();
          const kp = keyProblem(k, i);
          return (
            <div key={i} className="cr-item">
              <div className="cr-top">
                <input className="cr-title" value={t.title ?? ""} maxLength={30} placeholder="Name on the button, e.g. ✅ Order placed"
                  onChange={(e) => edit(i, { title: e.target.value })} />
                <label className="cr-key">Telegram word
                  <input value={t.key ?? ""} maxLength={15} placeholder="placed"
                    onChange={(e) => edit(i, { key: e.target.value.toLowerCase().replace(/\s/g, "") })} />
                </label>
                <select value={t.kind || "text"} onChange={(e) => edit(i, { kind: e.target.value })}>
                  {Object.entries(KINDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <span className="cr-btns">
                  <button type="button" className="btn" onClick={() => move(i, -1)} disabled={i === 0} title="Move up">↑</button>
                  <button type="button" className="btn" onClick={() => move(i, 1)} disabled={i === list.length - 1} title="Move down">↓</button>
                  <button type="button" className="btn" onClick={() => remove(i)} title="Delete">🗑</button>
                </span>
              </div>
              {kp && <div className="cr-warn">Telegram word: {kp}</div>}
              <textarea rows={3} value={t.text ?? ""} maxLength={900} placeholder="The message"
                onChange={(e) => edit(i, { text: e.target.value })} />
            </div>
          );
        })}
      </div>
      <button type="button" className="btn" onClick={add} disabled={list.length >= 40}>＋ Add a reply</button>
      <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>Press <b>Save settings</b> at the top when done.</p>
    </div>
  );
}

export default function SettingsPage() {
  const { data, loading, error, saving, mutate } = useResource<Row | null>(adminApi.getSettings, null);
  const [s, setS] = useState<Row>({});
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);

  // Seed the form once the row arrives; don't clobber edits in progress.
  useEffect(() => { if (data && !dirty) setS(data); }, [data, dirty]);

  const set = (patch: Row) => { setS((c) => ({ ...c, ...patch })); setDirty(true); setSaved(false); };
  const num = (v: any) => (v === "" || v == null ? 0 : Number(v));

  const save = async () => {
    // Sending 0 for a blank radius would mean "deliver nowhere" — leave the field
    // out entirely so the server keeps whatever it already has.
    const radius = num(s.max_delivery_km);

    const ok = await mutate(() => adminApi.saveSettings({
      ...(radius > 0 ? { max_delivery_km: radius } : {}),
      base_delivery_fee:    num(s.base_delivery_fee),
      base_delivery_km:     num(s.base_delivery_km) > 0 ? num(s.base_delivery_km) : 3,
      per_km_fee:           num(s.per_km_fee),
      // Only once migration 037 has added the column (the row then carries it);
      // sending it before would make the whole save fail.
      ...(s.road_factor !== undefined ? { road_factor: num(s.road_factor) >= 1 ? num(s.road_factor) : 1 } : {}),
      free_delivery_amount: num(s.free_delivery_amount),
      free_delivery_weight: num(s.free_delivery_weight),
      packing_fee_enabled:  !!s.packing_fee_enabled,
      packing_fee:          num(s.packing_fee),
      free_packing_amount:  num(s.free_packing_amount),
      free_packing_weight:  num(s.free_packing_weight),
      platform_fee_enabled: !!s.platform_fee_enabled,
      platform_fee_type:    s.platform_fee_type || "flat",
      platform_fee_value:   num(s.platform_fee_value),
      default_tax_rate:     num(s.default_tax_rate),
      min_order_value:      num(s.min_order_value),
      // Blank UPI details would silently send customers a link to pay nobody, so
      // only submit them when they're actually filled in.
      ...(String(s.upi_vpa || "").trim()        ? { upi_vpa: String(s.upi_vpa).trim() } : {}),
      ...(String(s.upi_payee_name || "").trim() ? { upi_payee_name: String(s.upi_payee_name).trim() } : {}),
      // Sent even when blank: clearing it is how you go back to a personal UPI ID.
      upi_intent:           String(s.upi_intent || "").trim(),
      cod_max_amount:       num(s.cod_max_amount),
      // Chat replies — only once migration 040 has added the columns.
      ...(s.chat_templates !== undefined ? {
        chat_templates: (Array.isArray(s.chat_templates) ? s.chat_templates : []).map((t: Row) => ({
          key: String(t.key || "").trim().toLowerCase(),
          title: String(t.title || "").trim(),
          kind: t.kind || "text",
          text: String(t.text || "").trim(),
        })),
        chat_signature: String(s.chat_signature || "").trim(),
      } : {}),
      // WhatsApp welcome — only once migration 039 has added the columns.
      ...(s.wa_welcome_text !== undefined ? {
        wa_welcome_image_url: String(s.wa_welcome_image_url || "").trim(),
        wa_welcome_text:      String(s.wa_welcome_text || "").trim(),
        wa_welcome_button:    String(s.wa_welcome_button || "").trim(),
      } : {}),
    }));
    if (ok) { setDirty(false); setSaved(true); }
  };

  if (loading) return <div className="panel"><p className="muted">Loading settings…</p></div>;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <div className="sub">Fees &amp; thresholds — applied live to the website and WhatsApp</div>
        </div>
        <div className="row" style={{ gap: 10 }}>
          {saved && !dirty && <span className="free">✓ Saved</span>}
          <button className="btn primary" disabled={saving || !dirty} onClick={save}>
            {saving ? "Saving…" : "Save settings"}
          </button>
        </div>
      </div>

      {error && <div className="panel" style={{ borderColor: "#f5c6c0" }}>
        <span style={{ color: "#c0392b" }}>{error}</span>
      </div>}

      {/* First on the page: whether the shop is open is the setting changed most
          often, and the most urgent one when it is wrong. It saves on its own,
          so it is not tied to the Save settings button above. */}
      <ShopHours />

      <div className="grid2">
        <div className="panel">
          <h2>Delivery distance &amp; price</h2>

          <div className="row" style={{ gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
            <div>
              <label>Price up to…</label>
              <input type="number" step="0.5" style={{ width: 90 }} value={s.base_delivery_km ?? ""}
                onChange={(e) => set({ base_delivery_km: e.target.value })} />
            </div>
            <span className="muted" style={{ paddingBottom: 10 }}>km</span>
            <div>
              <label>…costs ₹</label>
              <input type="number" style={{ width: 110 }} value={s.base_delivery_fee ?? ""}
                onChange={(e) => set({ base_delivery_fee: e.target.value })} />
            </div>
          </div>

          <div className="row" style={{ gap: 12, alignItems: "flex-end", flexWrap: "wrap", marginTop: 12 }}>
            <div>
              <label>Each extra km costs ₹</label>
              <input type="number" style={{ width: 110 }} value={s.per_km_fee ?? ""}
                onChange={(e) => set({ per_km_fee: e.target.value })} />
            </div>
            <div>
              <label>Deliver within (km)</label>
              <input type="number" step="0.5" style={{ width: 110 }} value={s.max_delivery_km ?? ""}
                onChange={(e) => set({ max_delivery_km: e.target.value })} />
            </div>
          </div>

          {s.road_factor !== undefined && (
            <div style={{ marginTop: 12 }}>
              <label>Road distance factor</label>
              <input type="number" step="0.05" min="1" max="3" style={{ width: 110 }} value={s.road_factor ?? ""}
                onChange={(e) => set({ road_factor: e.target.value })} />
              <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                The app measures a straight line from the shop; Google Maps and the rider go by road.
                Every km on this page is <b>straight line × this factor</b>. 1 = straight line.
                Around KPHB about <b>1.6</b> matches Google Maps (3 km straight ≈ 5 km by road).
                When you change it, enter the km above as road km in the same save.
              </p>
            </div>
          )}

          {/* Show the shopkeeper what they've just built, at real distances. */}
          <div className="fee-preview">
            {[2, Number(s.base_delivery_km) || 3, 5.4, 8].map((km) => (
              <span key={km}>{km} km → <b>{feeAt(km, s)}</b></span>
            ))}
          </div>
          <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
            Part-kilometres round up, so 5.4 km charges 3 extra km. Beyond the limit customers
            are told "we're not in your area yet". Distance is measured to the nearest branch.
          </p>

          <label style={{ marginTop: 14 }}>Free delivery above ₹</label>
          <input type="number" value={s.free_delivery_amount ?? ""}
            onChange={(e) => set({ free_delivery_amount: e.target.value })} />

          <label style={{ marginTop: 10 }}>…or above weight (kg)</label>
          <input type="number" step="0.1" value={s.free_delivery_weight ?? ""}
            onChange={(e) => set({ free_delivery_weight: e.target.value })} />
        </div>

        <div className="panel">
          <h2>Packing</h2>
          <div className="row">
            <input type="checkbox" checked={!!s.packing_fee_enabled}
              onChange={(e) => set({ packing_fee_enabled: e.target.checked })} />
            <span>Charge a packing fee</span>
          </div>
          <label style={{ marginTop: 8 }}>Packing fee ₹</label>
          <input type="number" value={s.packing_fee ?? ""} disabled={!s.packing_fee_enabled}
            onChange={(e) => set({ packing_fee: e.target.value })} />

          <label style={{ marginTop: 10 }}>Free packing above ₹</label>
          <input type="number" value={s.free_packing_amount ?? ""} disabled={!s.packing_fee_enabled}
            onChange={(e) => set({ free_packing_amount: e.target.value })} />

          <label style={{ marginTop: 10 }}>…or above weight (kg)</label>
          <input type="number" step="0.1" value={s.free_packing_weight ?? ""} disabled={!s.packing_fee_enabled}
            onChange={(e) => set({ free_packing_weight: e.target.value })} />
        </div>

        <div className="panel">
          <h2>Payments</h2>
          <label>UPI ID (money arrives here)</label>
          <input value={s.upi_vpa ?? ""} placeholder="8143325727@hdfc"
            onChange={(e) => set({ upi_vpa: e.target.value })} />

          <label style={{ marginTop: 10 }}>Payee name shown in the UPI app</label>
          <input value={s.upi_payee_name ?? ""} placeholder="Marrow Fresh"
            onChange={(e) => set({ upi_payee_name: e.target.value })} />

          {/* Merchant UPI IDs can't be paid the way a person's can — Google Pay
              and PhonePe reject a hand-built request and only accept the bank's
              own signed one. Pasting the QR's contents here fixes that. */}
          <label style={{ marginTop: 10 }}>Bank QR string <span className="muted">(optional)</span></label>
          <textarea rows={3} value={s.upi_intent ?? ""} placeholder="upi://pay?pa=...&pn=...&mc=...&sign=..."
            onChange={(e) => set({ upi_intent: e.target.value })} />
          <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
            Only needed if yours is a <b>merchant</b> UPI ID — the sign that it is:
            paying by QR works, but typing the UPI ID fails in Google Pay and PhonePe.
            Scan your bank's QR with any scanner app, copy the whole <code>upi://pay?…</code>
            text and paste it here. We fill in the amount and order number per order and
            send everything else, including the bank's signature, exactly as issued.
            Leave empty for a personal UPI ID.
          </p>

          <label style={{ marginTop: 10 }}>Cash on delivery allowed up to ₹</label>
          <input type="number" value={s.cod_max_amount ?? ""}
            onChange={(e) => set({ cod_max_amount: e.target.value })} />
          <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
            Bigger orders must pay by UPI first — the customer gets a payment link on
            WhatsApp and the order waits at <b>Payment pending</b> until you approve it.
            Set to 0 to stop taking cash altogether.
          </p>
        </div>

        <div className="panel">
          <h2>Platform fee</h2>
          <div className="row">
            <input type="checkbox" checked={!!s.platform_fee_enabled}
              onChange={(e) => set({ platform_fee_enabled: e.target.checked })} />
            <span>Charge a platform fee</span>
          </div>
          <label style={{ marginTop: 10 }}>Type</label>
          <select value={s.platform_fee_type || "flat"} disabled={!s.platform_fee_enabled}
            onChange={(e) => set({ platform_fee_type: e.target.value })}>
            <option value="flat">Flat ₹</option>
            <option value="percent">Percent %</option>
          </select>
          <label style={{ marginTop: 10 }}>Value</label>
          <input type="number" value={s.platform_fee_value ?? ""} disabled={!s.platform_fee_enabled}
            onChange={(e) => set({ platform_fee_value: e.target.value })} />
        </div>

        <div className="panel">
          <h2>Order</h2>
          <label>Default tax rate % <span className="muted">(fresh meat = 0)</span></label>
          <input type="number" step="0.01" value={s.default_tax_rate ?? ""}
            onChange={(e) => set({ default_tax_rate: e.target.value })} />

          <label style={{ marginTop: 10 }}>Minimum order value ₹ <span className="muted">(0 = none)</span></label>
          <input type="number" value={s.min_order_value ?? ""}
            onChange={(e) => set({ min_order_value: e.target.value })} />

          <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>
            Free-delivery and free-packing can also be waived by the <b>Rules</b> engine —
            e.g. "2kg of Chicken". Rules and these thresholds both apply; whichever matches first wins.
          </p>
        </div>
      </div>

      {s.wa_welcome_text !== undefined && <WelcomePanel s={s} set={set} />}
      {s.chat_templates !== undefined && <ChatRepliesPanel s={s} set={set} />}
    </>
  );
}
