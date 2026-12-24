import { useEffect, useState } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { Logo } from "./components/Logo";
import Dashboard from "./pages/Dashboard";
import Orders from "./pages/Orders";
import OrderDetail from "./pages/OrderDetail";
import NewOrder from "./pages/NewOrder";
import Products from "./pages/Products";
import ProductEdit from "./pages/ProductEdit";
import Reviews from "./pages/Reviews";
import Broadcast from "./pages/Broadcast";
import Coupons from "./pages/Coupons";
import Rules from "./pages/Rules";
import Slots from "./pages/Slots";
import SlotBoard from "./pages/SlotBoard";
import Chats from "./pages/Chats";
import Banners from "./pages/Banners";
import Contacts from "./pages/Contacts";
import SettingsPage from "./pages/Settings";
import Launch from "./pages/Launch";
import Login from "./pages/Login";
import DeliveryApp from "./delivery/DeliveryApp";
import { useAuth, auth, chatsApi } from "./lib/apiClient";
import { store } from "./lib/data";

// Shown in the footer. Bump on release.
const APP_VERSION = "0.1.0";

function Sidebar() {
  const [open, setOpen] = useState(false);
  const link = ({ isActive }: { isActive: boolean }) =>
    isActive ? "active" : "";
  return (
    <aside className={"sidebar" + (open ? " open" : "")}>
      <div className="side-top">
        {/* The lockup already contains the wordmark, so the typed-out name
            beside it would be the brand said twice. Tagline stays. */}
        <div className="brand brand-stack">
          <Logo dark size={34} />
          <div className="tag">ALWAYS FRESH · NEVER FROZEN</div>
        </div>
        <button className="sidebar-toggle" aria-label="Toggle menu" onClick={() => setOpen((o) => !o)}>☰</button>
      </div>
      <nav className="nav" onClick={() => setOpen(false)}>
        <NavLink to="/" end className={link}>📊 Dashboard</NavLink>
        <NavLink to="/new" className={link}>➕ New Order</NavLink>
        <NavLink to="/orders" className={link}>🧾 Orders</NavLink>
        <NavLink to="/slot-board" className={link}>📋 Slot board</NavLink>
        <NavLink to="/chats" className={link}>💬 Chats<ChatsBadge /></NavLink>
        <NavLink to="/products" className={link}>🥩 Products</NavLink>
        <NavLink to="/reviews" className={link}>⭐ Reviews</NavLink>
        <NavLink to="/broadcast" className={link}>📣 Broadcast</NavLink>
        <NavLink to="/coupons" className={link}>🎟️ Coupons</NavLink>
        <NavLink to="/slots" className={link}>🕒 Delivery slots</NavLink>
        <NavLink to="/rules" className={link}>📐 Rules</NavLink>
        <NavLink to="/banners" className={link}>🖼️ Banners</NavLink>
        <NavLink to="/contacts" className={link}>📇 Contacts</NavLink>
        <NavLink to="/settings" className={link}>⚙️ Settings</NavLink>
        <NavLink to="/launch" className={link}>🚀 Launch</NavLink>
      </nav>
{/* The real website. This used to point at #/shop — a prototype storefront
          inside this bundle whose orders never left the browser. */}
      <a className="open-delivery" href={SITE_URL} target="_blank" rel="noreferrer">
        🛒 Open Customer site →
      </a>
      <a className="open-delivery" href="#/delivery" target="_blank" rel="noreferrer">
        🛵 Open Delivery app →
      </a>
      <div className="side-foot">
        <div className="muted" style={{ marginBottom: 6 }}>{auth.email()}</div>
        <button className="btn sm" onClick={() => auth.logout()}>Sign out</button>
      </div>
    </aside>
  );
}

function AdminLayout() {
  return (
    <div className="app">
      <Sidebar />
      <main className="main">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/new" element={<NewOrder />} />
          <Route path="/orders" element={<Orders />} />
          <Route path="/orders/:id" element={<OrderDetail />} />
          <Route path="/slot-board" element={<SlotBoard />} />
          <Route path="/chats" element={<Chats />} />
          <Route path="/products" element={<Products />} />
          <Route path="/products/:id" element={<ProductEdit />} />
          <Route path="/reviews" element={<Reviews />} />
          <Route path="/broadcast" element={<Broadcast />} />
          <Route path="/coupons" element={<Coupons />} />
          <Route path="/slots" element={<Slots />} />
          <Route path="/rules" element={<Rules />} />
          <Route path="/banners" element={<Banners />} />
          <Route path="/contacts" element={<Contacts />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/launch" element={<Launch />} />
        </Routes>
      </main>

      {/* Standard application footer — identical on every screen, fixed to the
          bottom of the viewport so it never moves with page data or scrolling. */}
      <footer className="app-footer">
        <span>© {new Date().getFullYear()} Marrow Fresh · Admin</span>
        <span className="dot">·</span>
        <span>Always fresh · Never frozen</span>
        <span className="foot-right">v{APP_VERSION}</span>
      </footer>
    </div>
  );
}

// Where customers actually shop. Overridable so a staging admin can point at
// a staging site rather than at production.
const SITE_URL =
  (import.meta.env.VITE_SITE_URL as string | undefined) || "https://marrowfresh.com";

export default function App() {
  const token = useAuth();

  // While signed in: pull orders now, then poll every 15s so new orders appear
  // live without a manual refresh. Also ask once for notification permission.
  useEffect(() => {
    if (!token) return;
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
    store.refreshOrders();
    const iv = setInterval(() => store.refreshOrders(), 5000);
    return () => clearInterval(iv);
  }, [token]);

  return (
    <Routes>
{/* The delivery app has its own phone + PIN login, so it may not sit
          behind the admin gate.

          /shop is deliberately NOT routed. CustomerApp is a prototype
          storefront from before marrowfresh.com existed: it signs customers in
          with a hardcoded OTP printed on its own screen, prices baskets with a
          copy of the pricing engine that has since lost the free-delivery
          thresholds, and places orders with store.placeOrder — which appends to
          this browser's localStorage and never calls the API. It was public,
          linked from the admin sidebar as "Open Customer site", and every order
          taken through it was silently thrown away while the customer watched a
          tracking screen. The component is kept for reference; the route is
          gone. */}
      <Route path="/delivery/*" element={<DeliveryApp />} />
      <Route path="/*" element={token ? <AdminLayout /> : <Login />} />
    </Routes>
  );
}

// How many customers are waiting for a reply, beside "Chats" in the menu.
// Checked every 20 seconds; silent if the API can't be reached.
function ChatsBadge() {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => chatsApi.list().then((r) => alive && setN(r.waiting)).catch(() => {});
    load();
    const id = setInterval(load, 20000);
    const onPage = (e: Event) => alive && setN((e as CustomEvent<number>).detail);
    window.addEventListener("chats:waiting", onPage);
    return () => { alive = false; clearInterval(id); window.removeEventListener("chats:waiting", onPage); };
  }, []);
  return n > 0 ? <span className="nav-badge" aria-label={`${n} waiting`}>{n}</span> : null;
}
