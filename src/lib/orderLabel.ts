/// What an order is CALLED, everywhere the shop or a rider reads one.
///
/// Migration 035 gave every order a readable code — branch + MMDD + HHMMSS in
/// IST, e.g. KPHB1117074209 — because "#210" said nothing about when an order
/// came in or which shop was fulfilling it, and because a sequential number on
/// a payment page that needs no login can simply be counted upwards by anyone.
///
/// order_no has NOT gone away: it is still the internal sequence, the number
/// the installed phone app parses, and the only name the ~210 orders placed
/// before the migration were ever discussed by. So this falls back to #number
/// whenever there is no code — for those old orders, and for the minutes
/// between an API deploy and its migration, when the column does not exist yet
/// and the API deliberately stops asking for it.
///
/// Returns the code WITH no "#", and the number WITH one, so the result is
/// always ready to print and no caller has to decide.
export function orderLabel(o: { order_no?: number | null; order_code?: string | null }): string {
  const code = o.order_code?.trim();
  if (code) return code;
  return `#${o.order_no ?? ""}`;
}

/// True when `needle` plausibly refers to this order — used by the admin search
/// box, which has to keep finding "210" now that the visible id is a code.
export function orderMatches(
  o: { order_no?: number | null; order_code?: string | null },
  needle: string,
): boolean {
  const n = needle.trim().toLowerCase();
  if (!n) return false;
  return (
    String(o.order_no ?? "").includes(n) ||
    (o.order_code ?? "").toLowerCase().includes(n)
  );
}
