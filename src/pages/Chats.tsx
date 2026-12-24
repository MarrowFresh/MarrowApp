import { useCallback, useEffect, useRef, useState } from "react";
import { chatsApi, type ChatSummary, type ChatThread } from "../lib/apiClient";

// Customer chats from WhatsApp: what they wrote, what the bot answered on its
// own, and the shop's replies (typed here or in Telegram). A reply goes to the
// customer on WhatsApp exactly as typed, and Telegram is told it was answered.
//
// Kept in the API's memory only, by the shop's choice: the list starts empty
// again whenever the API restarts (every deploy). Telegram has the full record.

const LIST_EVERY_MS = 5000;
const THREAD_EVERY_MS = 4000;

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }).toLowerCase();

function ago(iso: string | null): string {
  if (!iso) return "";
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}

const who = (c: { name: string | null; phone: string }) => c.name || `+${c.phone}`;

// WhatsApp's own markup: *bold* and _italic_, shown the way the customer sees it.
function waText(text: string) {
  const parts = text.split(/(\*[^*\n]+\*|_[^_\n]+_)/g);
  return parts.map((p, i) =>
    /^\*[^*\n]+\*$/.test(p) ? <b key={i}>{p.slice(1, -1)}</b>
    : /^_[^_\n]+_$/.test(p) ? <i key={i}>{p.slice(1, -1)}</i>
    : p);
}

export default function Chats() {
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [listError, setListError] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [threadError, setThreadError] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  const loadList = useCallback(async () => {
    try {
      const r = await chatsApi.list();
      setChats(r.chats);
      setListError("");
      // Keep the menu badge in step without waiting for its own check.
      window.dispatchEvent(new CustomEvent("chats:waiting", { detail: r.waiting }));
    } catch (e) {
      setListError((e as Error).message);
    }
  }, []);

  const loadThread = useCallback(async (phone: string) => {
    try {
      const t = await chatsApi.get(phone);
      setThread(t);
      setThreadError("");
    } catch (e) {
      setThreadError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    loadList();
    const id = setInterval(loadList, LIST_EVERY_MS);
    return () => clearInterval(id);
  }, [loadList]);

  useEffect(() => {
    setThread(null);
    setSendError("");
    lastCount.current = 0;
    if (!sel) return;
    loadThread(sel);
    const id = setInterval(() => loadThread(sel), THREAD_EVERY_MS);
    return () => clearInterval(id);
  }, [sel, loadThread]);

  // Keep the newest message in view when one arrives.
  useEffect(() => {
    const n = thread?.messages.length ?? 0;
    if (n !== lastCount.current) {
      lastCount.current = n;
      bottom.current?.scrollIntoView({ block: "end" });
    }
  }, [thread]);

  const send = async () => {
    const text = draft.trim();
    if (!sel || !text || sending) return;
    setSending(true);
    setSendError("");
    try {
      await chatsApi.reply(sel, text);
      setDraft("");
      await Promise.all([loadThread(sel), loadList()]);
    } catch (e) {
      setSendError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  const waiting = chats?.filter((c) => c.waiting).length ?? 0;
  const current = chats?.find((c) => c.phone === sel);

  return (
    <div className={"ch" + (sel ? " ch-open" : "")}>
      <div className="page-head">
        <div>
          <h1>Chats</h1>
          <div className="sub">
            WhatsApp messages from customers. Your reply goes to them on WhatsApp exactly as you type it.
          </div>
        </div>
      </div>

      <div className="ch-wrap">
        <aside className="ch-list panel" aria-label="Conversations">
          <div className="ch-list-head">
            {waiting > 0 ? <b className="ch-waiting">⏳ {waiting} waiting for a reply</b> : <span className="muted">✓ Nobody waiting</span>}
          </div>
          {listError && <div className="ch-err">{listError}</div>}
          {chats === null && !listError && <div className="ch-empty">Loading…</div>}
          {chats?.length === 0 && (
            <div className="ch-empty">
              No customer messages in the last 24 hours.
              <small>Chats are kept in memory only, so this list starts empty again whenever the server restarts. Telegram has everything.</small>
            </div>
          )}
          {chats?.map((c) => (
            <button key={c.phone} className={"ch-item" + (c.phone === sel ? " sel" : "") + (c.waiting ? " wait" : "")}
              onClick={() => setSel(c.phone)}>
              <div className="ch-item-top">
                <b>{who(c)}</b>
                <span className="ch-time">{clock(c.last_at)}</span>
              </div>
              <div className="ch-item-last">
                {c.last_from === "shop" ? "You: " : c.last_from === "bot" ? "🤖 " : ""}{c.last_text}
              </div>
              {c.waiting && (
                <div className="ch-item-wait">⏳ {c.unanswered} unanswered · waiting {ago(c.waiting_since)}</div>
              )}
            </button>
          ))}
        </aside>

        <section className="ch-thread panel" aria-label="Conversation">
          {!sel && <div className="ch-empty">Pick a conversation on the left.</div>}
          {sel && (
            <>
              <div className="ch-thread-head">
                <button className="ch-back" onClick={() => setSel(null)} aria-label="Back to chats">←</button>
                <div>
                  <b>{thread ? who(thread) : current ? who(current) : `+${sel}`}</b>
                  <a className="ch-tel" href={`tel:+${sel}`}>📞 +{sel}</a>
                </div>
              </div>
              <div className="ch-msgs">
                {threadError && <div className="ch-err">{threadError}</div>}
                {thread?.messages.map((m, i) => (
                  <div key={i} className={"ch-msg " + m.from}>
                    <div className="ch-bubble">
                      {m.from === "bot" && <span className="ch-tag">🤖 Automatic reply</span>}
                      <div className="ch-text">{waText(m.text)}</div>
                      <div className="ch-meta">
                        {clock(m.at)}{m.from === "shop" && m.by ? ` · ${m.by}` : ""}
                      </div>
                    </div>
                  </div>
                ))}
                <div ref={bottom} />
              </div>
              {thread && !thread.can_reply ? (
                <div className="ch-closed">
                  ⏰ More than 24 hours since their last message — WhatsApp won't deliver a typed reply now.
                  Please <a href={`tel:+${sel}`}>call +{sel}</a>.
                </div>
              ) : (
                <div className="ch-reply">
                  {sendError && <div className="ch-err">{sendError}</div>}
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }}
                    placeholder="Type your reply…"
                    rows={2}
                    maxLength={4096}
                  />
                  <button className="btn primary" onClick={send} disabled={sending || !draft.trim()}>
                    {sending ? "Sending…" : "Send"}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
