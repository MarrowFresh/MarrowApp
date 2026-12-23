import { useEffect, useMemo, useState } from "react";
import { adminApi } from "../lib/apiClient";
import { productImage } from "../lib/productImage";
import type { PackItem } from "../lib/types";
import PackEditor from "./PackEditor";

type Row = Record<string, any>;

// products.category is a fixed list in the database (see ProductEdit).
const PRODUCT_CATEGORIES = ["Chicken", "Mutton", "Fish", "Prawns", "Crabs", "Eggs"];
// WhatsApp product rows are cut with "…" past about this many letters.
const WA_NAME = 28;
const NAME_MAX = 60;

const todayIst = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

/// Create a pack in one go: name, what's inside, price, dates, photo — one Save.
///
/// The pack is an ordinary product with is_pack and one "1 pack" size, so it
/// is created the same way as any product and its contents are saved straight
/// after. If the contents fail, the pack is left switched off rather than
/// showing as an empty "sold out" pack, and the shop is sent to finish it.
export default function CreatePack({ onCreated, onCancel }: {
  onCreated: (id: string, warning?: string) => void;
  onCancel: () => void;
}) {
  const [subs, setSubs] = useState<Row[]>([]);
  const [name, setName] = useState("");
  const [items, setItems] = useState<PackItem[]>([]);
  const [price, setPrice] = useState("");
  const [category, setCategory] = useState("");
  const [subId, setSubId] = useState("");
  const [from, setFrom] = useState(todayIst());
  const [to, setTo] = useState("");
  const [desc, setDesc] = useState("");
  const [image, setImage] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [catTouched, setCatTouched] = useState(false);

  useEffect(() => { adminApi.getSubcategories().then((r) => setSubs(r || [])).catch(() => setSubs([])); }, []);

  // The pack is listed under its main item: the category with the most of it
  // by price, unless the shop picks one itself.
  useEffect(() => {
    if (catTouched || items.length === 0) return;
    const byCat = new Map<string, number>();
    for (const it of items) {
      const c = it.category || "";
      if (c) byCat.set(c, (byCat.get(c) || 0) + (Number(it.qty) || 0) * (Number(it.price) || 0));
    }
    const best = [...byCat.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (best && best !== category) { setCategory(best); setSubId(""); }
  }, [items, catTouched, category]);

  // Same matching as the product page: a subcategory belongs to a category by
  // its parent, or by being the category itself (Seafood → Fish, Prawns, Crabs).
  const subsForCategory = useMemo(
    () => subs.filter((s) => s.categories?.name === category || s.name === category),
    [subs, category]);
  // WhatsApp lists only products with a subcategory, so one is always chosen.
  useEffect(() => {
    if (!subId && subsForCategory.length > 0) setSubId(subsForCategory[0].id);
  }, [subsForCategory, subId]);

  const separate = items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.price) || 0), 0);
  const priceN = Number(price);
  const weightG = items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.weight_g) || 0), 0);

  const problems: string[] = [];
  if (!name.trim()) problems.push("a name");
  if (items.length === 0) problems.push("at least one item inside");
  if (!(priceN > 0)) problems.push("the pack price");
  if (!category) problems.push("a category");
  if (category && !subId) problems.push("a sub-category");
  const datesBad = !!from && !!to && from > to;

  const save = async () => {
    if (problems.length || datesBad) return;
    setBusy(true); setErr(null);
    let id = "";
    try {
      const r: any = await adminApi.createProduct({
        name: name.trim(),
        category,
        subcategory_id: subId || null,
        unit: "1 pack",
        short_description: desc.trim() || null,
        image_url: image.trim() || null,
        is_pack: true,
        available_from: from || null,
        available_to: to || null,
        variants: [{ label: "1 pack", weight_g: weightG > 0 ? weightG : 1000, price: priceN }],
      });
      id = r?.id || "";
      if (!id) throw new Error("The server did not return the new pack.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create the pack.");
      setBusy(false);
      return;
    }
    try {
      await adminApi.savePackItems(id, items.map((x) => ({ variant_id: x.variant_id, qty: Number(x.qty) })));
      onCreated(id);
    } catch (e) {
      // Never leave an empty pack on sale.
      try { await adminApi.updateProduct(id, { available: false }); } catch { /* best effort */ }
      onCreated(id, "The pack was created but its contents could not be saved, so it is switched off. " +
        "Add the items under What’s inside, press Save changes, then set its status to Available. (" +
        (e instanceof Error ? e.message : "error") + ")");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel cp">
      <h2 style={{ marginBottom: 4 }}>🎁 Create pack</h2>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        A bundle of your products at one price. It shows on the website and on WhatsApp as soon as you save.
      </p>
      {err && <div className="pk-warn">{err}</div>}

      <div className="cp-step"><span>1</span> Name</div>
      <input style={{ width: "100%", maxWidth: 420 }} value={name} maxLength={NAME_MAX}
        placeholder="Xmas Biryani Pack" onChange={(e) => setName(e.target.value)} />
      <div className="pe-hint">
        {name.trim().length > WA_NAME
          ? <span style={{ color: "#b3261e" }}>WhatsApp shows only the first {WA_NAME} letters — “{name.trim().slice(0, WA_NAME - 1)}…”. A shorter name reads better.</span>
          : `Keep it short — WhatsApp shows ${WA_NAME} letters.`}
      </div>

      <div className="cp-step"><span>2</span> What’s inside &amp; price</div>
      <PackEditor draft packPrice={price} onPriceChange={setPrice} onItemsChange={setItems} />

      <div className="cp-step"><span>3</span> Where it’s listed</div>
      <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
        <div><label>Category</label>
          <select value={category} onChange={(e) => { setCategory(e.target.value); setSubId(""); setCatTouched(true); }}>
            <option value="">— select —</option>
            {PRODUCT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select></div>
        <div><label>Sub-category</label>
          <select value={subId} disabled={!category} onChange={(e) => setSubId(e.target.value)}>
            {subsForCategory.length === 0 && <option value="">— none —</option>}
            {subsForCategory.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></div>
      </div>
      <div className="pe-hint">Picked for you from the main item inside — change it if you like.</div>

      <div className="cp-step"><span>4</span> On sale dates</div>
      <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
        <div><label>From</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label>Until <span className="pe-opt">— last day included, empty = no end</span></label>
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      {datesBad && <div className="pk-warn">“From” has to be on or before “Until”.</div>}

      <div className="cp-step"><span>5</span> Photo &amp; description <span className="pe-opt">— optional</span></div>
      <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div style={{ flex: "1 1 260px" }}>
          <label>Photo address</label>
          <input style={{ width: "100%" }} value={image} placeholder="/img/packs/xmas-biryani.jpg or https://…"
            onChange={(e) => setImage(e.target.value)} />
          <label style={{ marginTop: 10 }}>Short description</label>
          <input style={{ width: "100%" }} value={desc} maxLength={140}
            placeholder="Everything for a family biryani, cut fresh."
            onChange={(e) => setDesc(e.target.value)} />
        </div>
        {image.trim() && (
          <img src={productImage(image.trim())} alt="" style={{ width: 120, height: 90, objectFit: "cover", borderRadius: 8 }}
            onError={(e) => ((e.target as HTMLImageElement).style.display = "none")} />
        )}
      </div>

      <div className="row" style={{ marginTop: 22, gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn primary" disabled={busy || problems.length > 0 || datesBad} onClick={save}>
          {busy ? "Saving…" : "Save pack"}
        </button>
        <button className="btn ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        {problems.length > 0 && <span className="muted" style={{ fontSize: 12 }}>Still needed: {problems.join(", ")}.</span>}
        {problems.length === 0 && separate > 0 && priceN >= separate && (
          <span style={{ fontSize: 12, color: "#b3261e" }}>The pack costs the same or more than buying separately.</span>
        )}
      </div>
    </div>
  );
}
