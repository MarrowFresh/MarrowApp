// Admin → backend API client + auth.
//
// Login goes through the backend (POST /api/auth/login), which validates against
// Supabase Auth and returns a short-lived admin JWT. The token is stored locally and
// sent as a Bearer on every /api/admin/* call. A 401 clears the session so the app
// falls back to the login screen.
import { useSyncExternalStore } from "react";
import type { Order, OrderStatus, PackItem, PackItemsSaved } from "./types";

// Empty base = same-origin (the admin is served from the backend itself), so calls
// go to a relative "/api/...". Set VITE_API_BASE only when hosting the admin on a
// different origin than the backend.
const API_BASE = (import.meta.env.VITE_API_BASE || "").replace(/\/+$/, "");
export const hasApi = true;

const TOKEN_KEY = "marrow_admin_token";
const EMAIL_KEY = "marrow_admin_email";

let token: string | null = localStorage.getItem(TOKEN_KEY);
let email: string = localStorage.getItem(EMAIL_KEY) || "";
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

// ─── Auth store (subscribe for re-render on login/logout) ────────────────────
export const auth = {
  subscribe(fn: () => void) {
    subs.add(fn);
    return () => subs.delete(fn);
  },
  token: () => token,
  email: () => email,
  isAuthed: () => !!token,

  async login(em: string, pw: string): Promise<void> {
    const res = await fetch(`${API_BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ email: em, password: pw }),
    });
    if (!res.ok) {
      let msg = "Login failed";
      try { msg = (await res.json()).error || msg; } catch { /* ignore */ }
      throw new Error(res.status === 401 ? "Invalid email or password." : msg);
    }
    const data = await res.json();
    token = data.token;
    email = data.email || em;
    localStorage.setItem(TOKEN_KEY, token as string);
    localStorage.setItem(EMAIL_KEY, email);
    notify();
  },

  logout() {
    token = null;
    email = "";
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EMAIL_KEY);
    notify();
  },
};

// React hook — returns the current token (null when logged out).
export function useAuth(): string | null {
  return useSyncExternalStore(auth.subscribe, () => token, () => token);
}

// ─── Authenticated fetch ─────────────────────────────────────────────────────
async function authFetch(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`${API_BASE}/api/${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401) {
    auth.logout(); // token expired/invalid → back to login
    throw new Error("Session expired. Please sign in again.");
  }
  if (!res.ok) throw new Error(`API ${path} → ${res.status}`);
  return res;
}

// ─── Admin data ──────────────────────────────────────────────────────────────
export async function fetchOrders(): Promise<Order[]> {
  const res = await authFetch("admin/orders");
  return (await res.json()) as Order[];
}

export interface StatusExtra { agentName?: string; agentPhone?: string; }

export async function patchOrderStatus(
  id: string, status: OrderStatus, extra?: StatusExtra,
): Promise<void> {
  const body: Record<string, unknown> = { status };
  if (extra?.agentName) body.agent_name = extra.agentName;
  if (extra?.agentPhone) body.agent_phone = extra.agentPhone;
  await authFetch(`admin/orders/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

// ─── Delivery staff ──────────────────────────────────────────────────────────
// Staff live in the database (orders.assigned_to is a FK to staff.id), so the
// dropdown and the assignment both work across browsers and machines.
export interface StaffMember {
  id: string;
  name: string;
  phone: string;
  role: "admin" | "delivery";
  active: boolean;
  /** Set once the rider links their Telegram; null = they get no Telegram ping. */
  telegram_chat_id?: string | null;
}

export async function fetchStaff(role?: "delivery" | "admin"): Promise<StaffMember[]> {
  const res = await authFetch(`admin/staff${role ? `?role=${role}` : ""}`);
  return (await res.json()) as StaffMember[];
}

export async function createStaff(input: {
  name: string;
  phone: string;
  role?: "delivery" | "admin";
  /** Exactly 6 digits — required for delivery staff, who sign in with it. */
  pin?: string;
}): Promise<StaffMember> {
  const res = await authFetch("admin/staff", { method: "POST", body: JSON.stringify(input) });
  const rows = (await res.json()) as StaffMember[];
  return rows[0];
}

// Reset a rider's PIN (they forgot it). The plain PIN is hashed server-side.
export async function resetStaffPin(staffId: string, pin: string): Promise<void> {
  await authFetch(`admin/staff/${encodeURIComponent(staffId)}/pin`, {
    method: "PATCH",
    body: JSON.stringify({ pin }),
  });
}

// Admin acting for a rider with no signal: set delivery status and/or a remark.
export async function patchOrderDelivery(
  orderId: string,
  input: { status?: string; remarks?: string }
): Promise<void> {
  await authFetch(`admin/orders/${encodeURIComponent(orderId)}/delivery`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

// Persist the delivery boy on the order. Pass null to clear.
export async function patchOrderAssign(orderId: string, staffId: string | null): Promise<void> {
  await authFetch(`admin/orders/${encodeURIComponent(orderId)}/assign`, {
    method: "PATCH",
    body: JSON.stringify({ staff_id: staffId }),
  });
}

// ─── Catalog & config (settings, coupons, rules, products, banners) ──────────
//
// These used to live in localStorage, which meant an edit here never reached the
// database — the bot, the website and the pricing engine kept reading the seeded
// values. Everything now goes through the backend.
//
// Deactivate rather than delete: orders reference products and coupon codes, so
// removing a row would orphan history.
async function getJson<T>(path: string): Promise<T> {
  const res = await authFetch(path);
  return (await res.json()) as T;
}

const send = (path: string, method: string, body?: unknown) =>
  authFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

/// Like send, for the endpoints whose answer the screen actually shows.
async function sendJson<T>(path: string, method: string, body?: unknown): Promise<T> {
  const res = await send(path, method, body);
  return (await res.json()) as T;
}

/// Whether the shop is taking orders right now.
export interface ShopStatus {
  open: boolean;
  mode: "auto" | "open" | "closed";
  open_time: string;
  close_time: string;
  opens_at: string | null;
  note: string | null;
  message: string;
}

/// Price an order through the SAME endpoint the website uses.
///
/// The admin used to run its own pricing engine, which is how Chicken Curry Cut
/// came to read ₹200 there and ₹129 to a customer. One engine, one answer.
///
/// This route is public — the website calls it unauthenticated — so it doesn't
/// go through authFetch.
export async function quoteOrder(body: Record<string, unknown>): Promise<any> {
  const res = await fetch(`${API_BASE}/api/checkout/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error("Could not price this order.");
  return res.json();
}

/// Create an order the shop took on the phone. The server re-prices everything
/// and its answer is what gets stored, whatever the browser worked out.
export async function createAdminOrder(body: Record<string, unknown>): Promise<any> {
  const res = await authFetch("admin/orders", { method: "POST", body: JSON.stringify(body) });
  return res.json();
}

// ─── Delivery slots (migration 038) ───────────────────────────────────────────

export interface DeliverySlot {
  id: string;
  name: string | null;
  start_time: string;          // "17:00:00"
  end_time: string;
  days: number[] | null;       // 0 = Sunday … 6 = Saturday; null = every day
  capacity: number;
  cutoff_minutes: number;
  active: boolean;
  sort_order: number;
}

/// One bookable time as customers see it — also what a phone order can pick.
export interface SlotOption {
  id: string;                  // "now" or "<slot id>@yyyy-MM-dd"
  slot_id?: string | null;
  kind?: "now" | "slot";
  label: string;               // "Today, 5–7 PM"
  date: string;
  available: boolean;
  reason: string | null;       // "Full" | "Closed for orders"
  left: number | null;
}

/// Like sendJson, but a refusal carries the server's own sentence ("The slot
/// has to end after it starts.") instead of "API … → 400".
async function sendReadable<T>(path: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}/api/${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    auth.logout();
    throw new Error("Session expired. Please sign in again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Could not save (${res.status}).`);
  return data as T;
}

export const slotsApi = {
  list: () => sendReadable<{ slots: DeliverySlot[]; preview: SlotOption[] }>("admin/delivery-slots", "GET"),
  create: (s: Partial<DeliverySlot>) => sendReadable<unknown>("admin/delivery-slots", "POST", s),
  update: (id: string, s: Partial<DeliverySlot>) =>
    sendReadable<unknown>(`admin/delivery-slots/${encodeURIComponent(id)}`, "PATCH", s),
  remove: (id: string) => sendReadable<unknown>(`admin/delivery-slots/${encodeURIComponent(id)}`, "DELETE"),
  /// The three customer-facing slot settings. Saved through the settings
  /// endpoint, which checks them and only touches the keys sent.
  saveSettings: (v: { instant_max_km?: number; booking_days?: number; instant_eta_text?: string }) =>
    sendReadable<unknown>("admin/settings", "PUT", v),
};

export const adminApi = {
  // Launch. getLaunch is public (no token) so the same call works from the site.
  getLaunch: () => getJson<any>("launch"),
  startLaunch: () => send('admin/launch/start', 'POST'),
  resetLaunch: () => send('admin/launch/reset', 'POST'),

  // settings is a single row
  getSettings: async () => (await getJson<any[]>("admin/settings"))[0] ?? null,
  saveSettings: (patch: Record<string, unknown>) => send("admin/settings", "PUT", patch),

  getCoupons: () => getJson<any[]>("admin/coupons"),
  createCoupon: (c: Record<string, unknown>) => send("admin/coupons", "POST", c),
  updateCoupon: (id: string, c: Record<string, unknown>) =>
    send(`admin/coupons/${encodeURIComponent(id)}`, "PATCH", c),
  deactivateCoupon: (id: string) => send(`admin/coupons/${encodeURIComponent(id)}`, "DELETE"),

  getRules: () => getJson<any[]>("admin/rules"),
  createRule: (r: Record<string, unknown>) => send("admin/rules", "POST", r),
  updateRule: (id: string, r: Record<string, unknown>) =>
    send(`admin/rules/${encodeURIComponent(id)}`, "PATCH", r),
  deactivateRule: (id: string) => send(`admin/rules/${encodeURIComponent(id)}`, "DELETE"),

  getProducts: () => getJson<any[]>("admin/products"),
  getProduct: (id: string) => getJson<any>(`admin/products/${encodeURIComponent(id)}`),
  getSubcategories: () => getJson<any[]>("admin/subcategories"),
  createProduct: (p: Record<string, unknown>) =>
    sendJson<{ ok?: boolean; id: string; slug?: string }>("admin/products", "POST", p),
  addVariant: (productId: string, v: Record<string, unknown>) =>
    send(`admin/products/${encodeURIComponent(productId)}/variants`, "POST", v),
  updateProduct: (id: string, p: Record<string, unknown>) =>
    send(`admin/products/${encodeURIComponent(id)}`, "PATCH", p),
  deactivateProduct: (id: string) => send(`admin/products/${encodeURIComponent(id)}`, "DELETE"),
  deleteVariant: (id: string) => send(`admin/variants/${encodeURIComponent(id)}`, "DELETE"),
  updateVariant: (id: string, v: Record<string, unknown>) =>
    send(`admin/variants/${encodeURIComponent(id)}`, "PATCH", v),

  // Packs v1: the contents of a pack product. PUT replaces the whole list.
  getPackItems: (productId: string) =>
    getJson<PackItem[]>(`admin/products/${encodeURIComponent(productId)}/pack-items`),
  savePackItems: (productId: string, items: { variant_id: string; qty: number }[]) =>
    sendJson<PackItemsSaved | PackItem[]>(`admin/products/${encodeURIComponent(productId)}/pack-items`, "PUT", items),

  resendReceipt: (id: string) =>
    send(`admin/orders/${encodeURIComponent(id)}/receipt`, "POST"),

  // ── Shop hours ────────────────────────────────────────────────────────────
  // Whether the shop is taking orders. Public on the server, but the admin is
  // the only thing that writes it.
  getShopStatus: () => getJson<ShopStatus>("shop/status"),
  saveShopHours: (v: {
    openTime?: string; closeTime?: string; mode?: string; note?: string | null;
  }) => sendJson<ShopStatus>("shop/hours", "PUT", v),

  // Cancel an order, with the reason kept on the row.
  cancelOrder: (id: string, reason: string) =>
    sendJson<{ ok: boolean; status: string; reason: string }>(
      `admin/orders/${encodeURIComponent(id)}/cancel`, "POST", { reason }),

  // Put the whole catalogue on pre-order, or take it all off again.
  preorderAll: (preorder: boolean, note?: string | null) =>
    sendJson<{ ok: boolean; preorder: boolean; count: number; message: string }>(
      "admin/products/preorder-all", "POST", { preorder, note: note || null }),

  getReviews: () => getJson<any[]>("admin/reviews"),
  getTelegramBot: () => getJson<{ username: string; link: string | null }>("admin/telegram-bot"),

  getBroadcastAudience: () => getJson<any>("admin/broadcast/audience"),
  getBroadcastTemplates: () => getJson<any>("admin/broadcast/templates"),
  getBroadcasts: () => getJson<any[]>("admin/broadcast"),
  sendBroadcast: async (b: Record<string, unknown>) =>
    (await send("admin/broadcast", "POST", b)).json(),

  getContacts: () => getJson<any>("admin/contacts"),

  getBanners: () => getJson<any[]>("admin/banners"),
  createBanner: (b: Record<string, unknown>) => send("admin/banners", "POST", b),
  updateBanner: (id: string, b: Record<string, unknown>) =>
    send(`admin/banners/${encodeURIComponent(id)}`, "PATCH", b),
  deactivateBanner: (id: string) => send(`admin/banners/${encodeURIComponent(id)}`, "DELETE"),
};

// ─── Order detail ────────────────────────────────────────────────────────────
export interface OrderDetailLine {
  name: string;
  qty: number;
  price_each: number;
  weight_each: number;
  line_total: number;
}
export interface OrderDetailCategory {
  category: string;
  items: OrderDetailLine[];
}
export interface OrderDetail {
  id: string;
  order_no: number;
  /// The readable order id the customer sees: branch + MMDD + HHMMSS in IST,
  /// e.g. KPHB1117074209. Null for orders placed before migration 035, and
  /// while the API is running ahead of it — show orderLabel(), not this.
  order_code?: string | null;
  status: OrderStatus;
  created_at?: string;
  delivered_at?: string | null;
  customer_name: string;
  customer_phone?: string | null;
  is_new_customer?: boolean;
  customer_order_seq?: number;
  customer_order_count?: number;
  assigned_to?: string | null;
  agent_name?: string | null;
  agent_phone?: string | null;
  remarks?: string | null;
  remarks_at?: string | null;
  remarks_by?: string | null;
  delivery_address?: string | null;
  branch?: string | null;
  distance_km: number;
  // What they thought of it, once delivered. Null = not answered.
  rating?: number | null;
  feedback?: string | null;
  feedback_at?: string | null;
  // The pin the customer dropped, when they shared one.
  delivery_lat?: number | null;
  delivery_lng?: number | null;
  instructions?: string | null;
  // Why it was cancelled, by whom and when — recorded on every cancellation
  // and, until now, shown nowhere.
  cancel_reason?: string | null;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  scheduled_for?: string | null;
  // The delivery slot booked (migration 038), as the customer saw it.
  scheduled_until?: string | null;
  delivery_window?: string | null;
  payment_method: string;
  payment_status: string;
  coupon_code?: string | null;
  subtotal: number;
  discount: number;
  delivery_fee: number;
  packing_fee: number;
  platform_fee: number;
  tax_total: number;
  grand_total: number;
  total_weight: number;
  categories: OrderDetailCategory[];
}

export async function fetchOrderDetail(id: string): Promise<OrderDetail> {
  const res = await authFetch(`admin/orders/${encodeURIComponent(id)}`);
  return (await res.json()) as OrderDetail;
}

// ─── Customer chats (WhatsApp ⇄ shop) ────────────────────────────────────────
// Recent conversations, held in the API's memory only (cleared when it
// restarts). A reply goes to the customer on WhatsApp exactly as typed.
export interface ChatSummary {
  phone: string;
  name: string | null;
  last_text: string;
  last_from: "customer" | "shop" | "bot";
  last_at: string;
  waiting: boolean;
  unanswered: number;
  waiting_since: string | null;
  can_reply: boolean;
}
export interface ChatMessage { at: string; from: "customer" | "shop" | "bot"; text: string; by: string | null }
export interface ChatThread { phone: string; name: string | null; can_reply: boolean; waiting: boolean; messages: ChatMessage[] }

export type ChatKind = "text" | "location" | "qr";
export interface ChatTemplate { key: string; title: string; kind: ChatKind; text: string }
export interface ChatTemplatesResponse {
  templates: ChatTemplate[];
  signature: string;
  context: { eta: string; hours: string; km: string };
}

export const chatsApi = {
  list: () => sendReadable<{ waiting: number; chats: ChatSummary[] }>("admin/chats", "GET"),
  get: (phone: string) => sendReadable<ChatThread>(`admin/chats/${encodeURIComponent(phone)}`, "GET"),
  reply: (phone: string, text: string, kind: ChatKind = "text", amount?: number) =>
    sendReadable<{ sent: boolean }>(`admin/chats/${encodeURIComponent(phone)}/reply`, "POST", { text, kind, amount }),
  templates: () => sendReadable<ChatTemplatesResponse>("admin/chats/templates", "GET"),
};
