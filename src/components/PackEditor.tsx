import { useEffect, useMemo, useRef, useState } from "react";
import { adminApi } from "../lib/apiClient";
import type { PackItem } from "../lib/types";

type Row = Record<string, any>;
const inr = (n: number) => "₹" + Number(n || 0).toLocaleString("en-IN");
const MAX_ITEMS = 10;
const MAX_QTY = 50;

/// "What's inside" editor for a pack product.
///
/// On the product page the contents are saved by the page's own Save changes
/// (through registerSave), and by the "Save contents" button here. The pack's
/// price is the pack's own variant price, edited here for convenience.
///
/// draft: used by Create pack before the pack exists. Nothing is loaded or
/// saved here; the list is handed up through onItemsChange.
export default function PackEditor({
  packId, packPrice, onPriceChange, draft = false, onItemsChange, registerSave,
}: {
  packId?: string;
  packPrice: number | string;
  onPriceChange: (v: string) => void;
  draft?: boolean;
  onItemsChange?: (items: PackItem[]) => void;
  registerSave?: (fn: (() => Promise<boolean>) | null) => void;
}) {
  const [items, setItems] = useState<PackItem[]>([]);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);        // non-blocking info/error
  const [ok, setOk] = useState(false);
  const [products, setProducts] = useState<Row[]>([]);
  const [pickP, setPickP] = useState("");
  const [pickV, setPickV] = useState("");
  const [pickQ, setPickQ] = useState("1");

  useEffect(() => {
    let alive = true;
    adminApi.getProducts().then((r) => alive && setProducts(r || [])).catch(() => {});
    if (draft || !packId) { setLoading(false); return () => { alive = false; }; }
    adminApi.getPackItems(packId)
      .then((r) => alive && setItems(Array.isArray(r) ? r : []))
      .catch((e) => alive && setMsg(
        /→ (404|500|502|503)/.test(String(e?.message))
          ? "Pack contents are not available yet (the server update hasn’t been released). You can still set the price; contents will work once it is."
          : "Could not load the pack contents: " + (e?.message || "error")))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [packId, draft]);

  // Components: real products only — never a pack, never this one.
  const choices = useMemo(
    () => products
      .filter((x) => x.id !== packId && !x.is_pack && (x.product_variants || []).some((v: Row) => v.hidden !== true))
      .sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [products, packId]);
  const pickedProduct = choices.find((x) => x.id === pickP);
  const pickedVariants: Row[] = (pickedProduct?.product_variants || []).filter((v: Row) => v.hidden !== true);

  // Live price of a component: what the products list says now, falling back to
  // the price the server returned with the item.
  const livePrice = (it: PackItem) => {
    for (const pr of products) {
      const v = (pr.product_variants || []).find((x: Row) => x.id === it.variant_id);
      if (v) return Number(v.price) || 0;
    }
    return Number(it.price) || 0;
  };
  const separate = items.reduce((s, it) => s + (Number(it.qty) || 0) * livePrice(it), 0);
  const price = Number(packPrice) || 0;
  const saving = separate - price;

  const change = (next: PackItem[]) => { setItems(next); setDirty(true); setOk(false); onItemsChange?.(next); };
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const n = items.slice(); [n[i], n[j]] = [n[j], n[i]]; change(n);
  };

  const add = () => {
    const v = pickedVariants.find((x) => x.id === pickV);
    const q = Number(pickQ);
    if (!pickedProduct || !v) return;
    if (!(q > 0 && q <= MAX_QTY)) { setMsg(`Quantity must be more than 0 and at most ${MAX_QTY}.`); return; }
    if (items.length >= MAX_ITEMS) { setMsg(`A pack can hold at most ${MAX_ITEMS} items.`); return; }
    if (items.some((x) => x.variant_id === v.id)) { setMsg("That size is already in the pack — change its quantity instead."); return; }
    setMsg(null);
    change([...items, {
      variant_id: v.id, qty: q, label: v.label || `${v.weight_g}g`,
      product_id: pickedProduct.id, product_name: pickedProduct.name,
      category: pickedProduct.category, price: Number(v.price) || 0,
      weight_g: Number(v.weight_g) || 0, available: v.available !== false,
    }]);
    setPickV(""); setPickQ("1");
  };

  /// Saves the contents; true when saved (or nothing to save).
  const save = async (): Promise<boolean> => {
    if (draft || !packId) return true;
    if (items.length < 1) { setMsg("Add at least one item before saving the contents."); return false; }
    if (items.some((x) => !(Number(x.qty) > 0 && Number(x.qty) <= MAX_QTY))) {
      setMsg(`Every quantity must be more than 0 and at most ${MAX_QTY}.`); return false;
    }
    setBusy(true); setMsg(null);
    try {
      const r: any = await adminApi.savePackItems(packId, items.map((x) => ({ variant_id: x.variant_id, qty: Number(x.qty) })));
      const list = Array.isArray(r) ? r : (r?.items || r?.pack_items);
      if (Array.isArray(list)) setItems(list);
      setDirty(false); setOk(true);
      return true;
    } catch (e) {
      const m = String((e as Error)?.message || "");
      setMsg(/→ (404|500|502|503)/.test(m)
        ? "The server couldn’t save pack contents (not released yet?). Nothing was changed."
        : /→ 400/.test(m)
          ? "The server rejected these contents — check quantities, that no item is itself a pack, and that the pack is switched on and saved first."
          : "Could not save the contents: " + m);
      return false;
    } finally { setBusy(false); }
  };

  // The page's Save changes saves the contents too, when they changed — one
  // button for the whole pack. The ref keeps the latest list in reach.
  const saveRef = useRef(save);
  saveRef.current = save;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    if (!registerSave) return;
    registerSave(() => (dirtyRef.current ? saveRef.current() : Promise.resolve(true)));
    return () => registerSave(null);
  }, [registerSave]);

  return (
    <section className="panel">
      <div className="strip"><h2>What’s inside</h2><span className="rule" /></div>
      <div className="pe-hint" style={{ marginTop: 0 }}>
        Pick a product, its size and how many, then press <b>＋ Add to pack</b>. Repeat for each item.
      </div>

      {msg && <div className="pk-note">{msg}</div>}
      {loading && <p className="muted">Loading contents…</p>}

      {items.map((it, i) => (
        <div className="pk-item" key={it.variant_id}>
          <div>
            <div className="nm">
              {/* "Curry Cut" alone is ambiguous in a mutton + chicken pack. */}
              {it.category && !it.product_name.toLowerCase().includes(it.category.toLowerCase())
                ? `${it.category} ${it.product_name}` : it.product_name}{" "}
              <span className="muted">· {it.label}</span>
            </div>
            <div className="sub">
              {inr(livePrice(it))} each{it.available === false ? " · currently unavailable ⚠" : ""}
              {" · "}{inr(livePrice(it) * (Number(it.qty) || 0))}
            </div>
          </div>
          <div className="ctl">
            <input type="number" min={0.5} max={MAX_QTY} step={0.5} value={it.qty} aria-label="Quantity"
              onChange={(e) => change(items.map((x, j) => j === i ? { ...x, qty: e.target.value as any } : x))} />
            <button className="btn sm ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
            <button className="btn sm ghost" onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label="Move down">↓</button>
            <button className="btn sm ghost" onClick={() => change(items.filter((_, j) => j !== i))} aria-label="Remove">✕</button>
          </div>
        </div>
      ))}
      {!loading && items.length === 0 && <p className="muted">Nothing in this pack yet.</p>}

      {items.length < MAX_ITEMS && (
        <div className="pk-add">
          <div className="r">
            <select value={pickP} onChange={(e) => { setPickP(e.target.value); setPickV(""); }}>
              <option value="">Choose a product…</option>
              {choices.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.category})</option>)}
            </select>
            <select value={pickV} onChange={(e) => setPickV(e.target.value)} disabled={!pickedProduct}>
              <option value="">Size…</option>
              {pickedVariants.map((v) => <option key={v.id} value={v.id}>{v.label || `${v.weight_g}g`} — {inr(v.price)}</option>)}
            </select>
          </div>
          <div className="r">
            <input type="number" min={0.5} max={MAX_QTY} step={0.5} value={pickQ} aria-label="Quantity"
              onChange={(e) => setPickQ(e.target.value)} style={{ maxWidth: 90, flex: "0 0 90px" }} />
            <button className="btn sm accent" disabled={!pickV} onClick={add}>＋ Add to pack</button>
          </div>
        </div>
      )}

      <div className="pk-sum">
        <div><b>{inr(separate)}</b><span>Bought separately</span></div>
        <div>
          <b><input type="number" value={packPrice ?? ""} style={{ width: 88, textAlign: "center" }}
            aria-label="Pack price" onChange={(e) => onPriceChange(e.target.value)} /></b>
          <span>Pack price (today)</span>
        </div>
        <div><b style={{ color: saving > 0 ? "var(--good, #1b7f3b)" : "var(--bad, #b3261e)" }}>{saving > 0 ? inr(saving) : "—"}</b><span>Customer saves</span></div>
      </div>
      {items.length > 0 && price > 0 && price >= separate && (
        <div className="pk-warn">⚠ The pack price ({inr(price)}) is not lower than buying separately ({inr(separate)}). Customers would save nothing.</div>
      )}
      {!draft && (
        <div className="row" style={{ justifyContent: "flex-end", gap: 8, marginTop: 12, alignItems: "center" }}>
          {dirty && <span className="muted" style={{ fontSize: 12 }}>Not saved yet — press Save changes</span>}
          <button className="btn" disabled={busy || !dirty} onClick={save}>
            {busy ? "Saving…" : ok && !dirty ? "✓ Contents saved" : "Save contents"}
          </button>
        </div>
      )}
    </section>
  );
}
