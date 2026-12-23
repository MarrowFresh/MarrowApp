import { useEffect, useMemo, useState } from "react";
import { adminApi } from "../lib/apiClient";
import { productImage } from "../lib/productImage";
import { applyStatus, STATUS, type ProductStatus } from "../lib/productStatus";
import { gramsFromLabel, piecesFromLabel, QUICK_SIZES } from "../lib/sizes";

type Row = Record<string, any>;

// products.category is a fixed list in the database. The categories TABLE
// groups the seafood under "Seafood", which the products column does not
// accept, so the box offers the real values (as on the product page).
const PRODUCT_CATEGORIES = ["Chicken", "Mutton", "Fish", "Prawns", "Crabs", "Eggs"];
const inr = (n: number) => "₹" + Number(n || 0).toLocaleString("en-IN");

type Size = { label: string; weight_g: string; price: string; mrp: string; auto: boolean };
const blank = (label = "", grams: number | null = null): Size =>
  ({ label, weight_g: grams ? String(grams) : "", price: "", mrp: "", auto: grams != null });

/// Add an ordinary product: name, where it's listed, its sizes and prices.
/// Packs (bundles) have their own form, Create pack.
export default function AddProduct({ onAdded, onCancel }: {
  onAdded: (id: string) => void;
  onCancel: () => void;
}) {
  const [subs, setSubs] = useState<Row[]>([]);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [subId, setSubId] = useState("");
  const [sizes, setSizes] = useState<Size[]>([blank("500g", 500)]);
  const [desc, setDesc] = useState("");
  const [image, setImage] = useState("");
  const [status, setStatus] = useState<ProductStatus>("available");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { adminApi.getSubcategories().then((r) => setSubs(r || [])).catch(() => setSubs([])); }, []);

  const subsForCategory = useMemo(
    () => subs.filter((s) => s.categories?.name === category || s.name === category),
    [subs, category]);
  // WhatsApp lists only products with a sub-category, so one is picked for you.
  useEffect(() => {
    if (subsForCategory.length > 0 && !subsForCategory.some((s) => s.id === subId)) setSubId(subsForCategory[0].id);
    if (subsForCategory.length === 0 && subId) setSubId("");
  }, [subsForCategory, subId]);

  const isEggs = category === "Eggs";

  // Typing "1kg" fills 1000 g; a grams box the shop typed into is left alone.
  const setSize = (i: number, patch: Partial<Size>) => setSizes((all) => all.map((s, j) => {
    if (j !== i) return s;
    const next = { ...s, ...patch };
    if (patch.label !== undefined && (s.auto || s.weight_g === "")) {
      const g = gramsFromLabel(patch.label);
      if (g) { next.weight_g = String(g); next.auto = true; }
    }
    if (patch.weight_g !== undefined) next.auto = false;
    return next;
  }));
  const addQuick = (label: string, grams: number) => {
    if (sizes.some((s) => s.label.trim().toLowerCase() === label.toLowerCase())) return;
    // Replace the first row while it is still untouched.
    if (sizes.length === 1 && !sizes[0].price && !sizes[0].label) { setSizes([blank(label, grams)]); return; }
    setSizes((all) => [...all, blank(label, grams)]);
  };

  // Eggs and other counted items: a size is "6 pcs" / "12 pcs"; the weight is
  // only a rough figure for delivery by weight, so it is filled for them.
  const gramsOf = (s: Size) => {
    const typed = Number(s.weight_g);
    if (typed > 0) return typed;
    const pcs = piecesFromLabel(s.label);
    return isEggs && pcs ? pcs * 60 : 0;
  };

  const labels = sizes.map((s) => s.label.trim().toLowerCase());
  const problems: string[] = [];
  if (!name.trim()) problems.push("a name");
  if (!category) problems.push("a category");
  if (sizes.length === 0) problems.push("at least one size");
  sizes.forEach((s, i) => {
    const n = sizes.length > 1 ? ` (size ${i + 1})` : "";
    if (!s.label.trim()) problems.push("a size name" + n);
    if (!(Number(s.price) > 0)) problems.push("a price" + n);
    if (!(gramsOf(s) > 0)) problems.push("the weight in grams" + n);
  });
  if (new Set(labels.filter(Boolean)).size !== labels.filter(Boolean).length) problems.push("different names for each size");
  const mrpBad = sizes.some((s) => s.mrp !== "" && Number(s.mrp) <= Number(s.price));

  const save = async () => {
    if (problems.length || mrpBad) return;
    setBusy(true); setErr(null);
    try {
      const r: any = await adminApi.createProduct({
        name: name.trim(),
        category,
        subcategory_id: subId || null,
        unit: sizes[0].label.trim(),
        short_description: desc.trim() || null,
        image_url: image.trim() || null,
        variants: sizes.map((s) => ({
          label: s.label.trim(),
          weight_g: gramsOf(s),
          price: Number(s.price),
          mrp: Number(s.mrp) > Number(s.price) ? Number(s.mrp) : null,
        })),
      });
      const id: string = r?.id || "";
      // A new product starts on sale; anything else is applied straight after.
      if (id && status !== "available") {
        await applyStatus({ id }, status);
        if (status === "preorder" && note.trim()) await adminApi.updateProduct(id, { preorder_note: note.trim() });
      }
      onAdded(id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not add the product");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel cp">
      <h2 style={{ marginBottom: 4 }}>＋ Add product</h2>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        One product, in as many sizes as you sell it. For a bundle at one price, use <b>🎁 Create pack</b> instead.
      </p>
      {err && <div className="pk-warn">{err}</div>}

      <div className="cp-step"><span>1</span> Name &amp; where it’s listed</div>
      <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div style={{ flex: "1 1 220px" }}><label>Name</label>
          <input style={{ width: "100%" }} value={name} maxLength={60} placeholder="Boneless"
            onChange={(e) => setName(e.target.value)} /></div>
        <div><label>Category</label>
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">— select —</option>
            {PRODUCT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select></div>
        <div><label>Sub-category</label>
          <select value={subId} disabled={!category} onChange={(e) => setSubId(e.target.value)}>
            {subsForCategory.length === 0 && <option value="">— none —</option>}
            {subsForCategory.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></div>
      </div>
      <div className="pe-hint">The name customers see, e.g. “Curry Cut” — the category is shown with it.</div>

      <div className="cp-step"><span>2</span> Sizes &amp; prices</div>
      <div className="row" style={{ gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        <span className="muted" style={{ fontSize: 12, alignSelf: "center" }}>Quick add:</span>
        {(isEggs
          ? [{ label: "6 pcs", weight_g: 360 }, { label: "12 pcs", weight_g: 720 }, { label: "30 pcs", weight_g: 1800 }]
          : QUICK_SIZES).map((q) => (
          <button key={q.label} type="button" className="btn sm ghost"
            disabled={labels.includes(q.label.toLowerCase())}
            onClick={() => addQuick(q.label, q.weight_g)}>＋ {q.label}</button>
        ))}
      </div>

      {sizes.map((s, i) => {
        const off = Number(s.mrp) > Number(s.price) ? Math.round(((Number(s.mrp) - Number(s.price)) / Number(s.mrp)) * 100) : 0;
        return (
          <div className="row cp-size" key={i} style={{ gap: 10, marginBottom: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <div><label>Size</label>
              <input style={{ width: 100 }} value={s.label} placeholder={isEggs ? "12 pcs" : "500g"}
                onChange={(e) => setSize(i, { label: e.target.value })} /></div>
            <div><label>Grams</label>
              <input type="number" min={1} style={{ width: 90 }} value={s.weight_g}
                placeholder={isEggs ? "auto" : "500"}
                onChange={(e) => setSize(i, { weight_g: e.target.value })} /></div>
            <div><label>Price ₹</label>
              <input type="number" min={1} style={{ width: 100 }} value={s.price}
                onChange={(e) => setSize(i, { price: e.target.value })} /></div>
            <div><label>Was ₹ <span className="pe-opt">— optional</span></label>
              <input type="number" style={{ width: 100 }} value={s.mrp} placeholder="—"
                title="Shown struck through beside the price. Leave empty for no discount."
                onChange={(e) => setSize(i, { mrp: e.target.value })} /></div>
            {off > 0 && <span className="muted" style={{ fontSize: 12, alignSelf: "center" }}>{off}% off</span>}
            {sizes.length > 1 && (
              <button className="btn sm ghost" title="Remove this size" style={{ alignSelf: "flex-end" }}
                onClick={() => setSizes((all) => all.filter((_, j) => j !== i))}>✕</button>
            )}
          </div>
        );
      })}
      <button className="btn sm ghost" onClick={() => setSizes((all) => [...all, blank()])}>＋ Add another size</button>
      {mrpBad && <div className="pk-warn">“Was” has to be higher than the price — or leave it empty.</div>}
      <div className="pe-hint">
        Grams fill themselves when the size is like “500g” or “1kg”. The cheapest size is the “from” price on the website
        {sizes.some((s) => Number(s.price) > 0)
          ? ` (${inr(Math.min(...sizes.filter((s) => Number(s.price) > 0).map((s) => Number(s.price))))}).`
          : "."}
      </div>

      <div className="cp-step"><span>3</span> Photo &amp; description <span className="pe-opt">— optional, can be added later</span></div>
      <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div style={{ flex: "1 1 260px" }}>
          <label>Photo address</label>
          <input style={{ width: "100%" }} value={image} placeholder="/img/mutton-boneless.jpg or https://…"
            onChange={(e) => setImage(e.target.value)} />
          <label style={{ marginTop: 10 }}>Short description</label>
          <input style={{ width: "100%" }} value={desc} maxLength={140} placeholder="Tender goat, bone-in pieces."
            onChange={(e) => setDesc(e.target.value)} />
        </div>
        {image.trim() && (
          <img src={productImage(image.trim())} alt="" style={{ width: 120, height: 90, objectFit: "cover", borderRadius: 8 }}
            onError={(e) => ((e.target as HTMLImageElement).style.display = "none")} />
        )}
      </div>

      <div className="cp-step"><span>4</span> Show it to customers?</div>
      <div className="st-list" role="radiogroup" aria-label="Product status" style={{ maxWidth: 560 }}>
        {STATUS.filter((st) => st.id !== "soldout").map((st) => (
          <button key={st.id} type="button" role="radio" className="st-opt"
            aria-checked={status === st.id} onClick={() => setStatus(st.id)}>
            <span className="dot" />
            <span className="t"><b>{st.label}</b><span>{st.hint}</span></span>
          </button>
        ))}
      </div>
      {status === "preorder" && (
        <div style={{ marginTop: 12, maxWidth: 420 }}>
          <label>What the customer is told</label>
          <input style={{ width: "100%" }} value={note}
            placeholder="We source these to order rather than keeping them on ice."
            onChange={(e) => setNote(e.target.value)} />
        </div>
      )}

      <div className="row" style={{ marginTop: 22, gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn primary" disabled={busy || problems.length > 0 || mrpBad} onClick={save}>
          {busy ? "Saving…" : "Save product"}
        </button>
        <button className="btn ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        {problems.length > 0 && <span className="muted" style={{ fontSize: 12 }}>Still needed: {problems.join(", ")}.</span>}
      </div>
    </div>
  );
}
