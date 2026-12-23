// Size labels the shop types ("500g", "1 kg", "1.5kg", "12 pcs") and what
// they mean, so the grams box fills itself and nobody types 1000 for "1kg".

/// Grams in a size label: "500g" → 500, "1kg" / "1 KG" → 1000, "1.5 kg" → 1500.
/// null when the label is not a weight ("12 pcs", "1 pack", "").
export function gramsFromLabel(label: string | null | undefined): number | null {
  const m = String(label ?? "").trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(kg|kgs|g|gm|gms|grams?)$/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!(n > 0)) return null;
  return Math.round(m[2].startsWith("k") ? n * 1000 : n);
}

/// Pieces in a size label: "12 pcs" / "6 pieces" / "12" → 12. null otherwise.
export function piecesFromLabel(label: string | null | undefined): number | null {
  const m = String(label ?? "").trim().toLowerCase().match(/^(\d+)\s*(pcs?|pieces?|nos?)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n : null;
}

/// The one-tap sizes offered when adding a product.
export const QUICK_SIZES: { label: string; weight_g: number }[] = [
  { label: "250g", weight_g: 250 },
  { label: "500g", weight_g: 500 },
  { label: "750g", weight_g: 750 },
  { label: "1kg", weight_g: 1000 },
  { label: "2kg", weight_g: 2000 },
];
