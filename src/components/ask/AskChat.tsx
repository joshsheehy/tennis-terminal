'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import styles from './AskChat.module.css';
import { AskCard } from './AskCards';
import { MENU, type MenuOption } from './menu';

type ToolState = { id: string; label: string; status: 'running' | 'done' | 'error' };
type Call = { name: string; input: unknown };
type Card = { tool: string; data: unknown };
type Msg = { id: string; role: 'user' | 'assistant'; text: string; tools: ToolState[]; calls: Call[]; cards: Card[]; error?: string; done?: boolean };

const CODE_KEY = 'tc_ask_code';
const NEXT_LINE = /\n*NEXT:[^\n]*$/;

/** The answer without its trailing follow-up line (also hides a half-streamed one). */
const visibleText = (text: string) => text.replace(/\n*NEXT:[\s\S]*$/, '').trimEnd();
const followupsOf = (text: string): string[] => {
  const m = NEXT_LINE.exec(text.trimEnd());
  return m ? m[0].replace(/^\s*NEXT:\s*/, '').split('|').map((s) => s.trim()).filter(Boolean).slice(0, 3) : [];
};
const uid = () => Math.random().toString(36).slice(2, 10);

/**
 * What the AI is told about an earlier answer. Its words, plus which lookups it ran, so a follow-up like "why is that
 * one unlikely?" can run the same lookup again instead of guessing.
 */
function historyText(m: Msg): string {
  const lookups = m.calls.map((c) => `[lookup: ${c.name} ${JSON.stringify(c.input)}]`).join(' ');
  return [visibleText(m.text), lookups].filter(Boolean).join('\n\n');
}

export default function AskChat({ testMode }: { testMode: boolean }) {
  const [code, setCode] = useState<string | null>(null);
  const [codeDraft, setCodeDraft] = useState('');
  const [codeError, setCodeError] = useState('');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [openCat, setOpenCat] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    try {
      setCode(localStorage.getItem(CODE_KEY) ?? '');
    } catch {
      setCode('');
    }
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs]);

  useEffect(() => {
    if (!menuOpen) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const patch = useCallback((id: string, fn: (m: Msg) => Msg) => setMsgs((all) => all.map((m) => (m.id === id ? fn(m) : m))), []);

  async function send(raw: string) {
    const question = raw.trim();
    if (!question || busy || !code) return;
    const history = [...msgs.filter((m) => !m.error), { role: 'user' as const, text: question, calls: [] as Call[], tools: [], cards: [], id: '' }]
      .map((m) => ({ role: m.role, content: m.role === 'assistant' ? historyText(m as Msg) : m.text }))
      .filter((m) => m.content)
      .slice(-12);
    while (history.length && history[0].role !== 'user') history.shift();

    const userMsg: Msg = { id: uid(), role: 'user', text: question, tools: [], calls: [], cards: [] };
    const botId = uid();
    setMsgs((all) => [...all, userMsg, { id: botId, role: 'assistant', text: '', tools: [], calls: [], cards: [] }]);
    setInput('');
    setBusy(true);
    if (areaRef.current) areaRef.current.style.height = 'auto';

    try {
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ask-code': code },
        body: JSON.stringify({ messages: history }),
      });
      if (res.status === 401) {
        try {
          localStorage.removeItem(CODE_KEY);
        } catch {}
        setCode('');
        setCodeError('That code was not accepted. Enter it again.');
        setMsgs((all) => all.filter((m) => m.id !== botId && m.id !== userMsg.id));
        return;
      }
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => null);
        patch(botId, (m) => ({ ...m, error: j?.error ?? 'Something went wrong. Try again.', done: true }));
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          let e: { type: string; [k: string]: unknown };
          try {
            e = JSON.parse(line);
          } catch {
            continue;
          }
          if (e.type === 'text') patch(botId, (m) => ({ ...m, text: m.text + String(e.text) }));
          else if (e.type === 'tool') {
            const t = { id: String(e.id), label: String(e.label), status: e.status as ToolState['status'] };
            patch(botId, (m) => ({
              ...m,
              tools: m.tools.some((x) => x.id === t.id) ? m.tools.map((x) => (x.id === t.id ? t : x)) : [...m.tools, t],
              calls: e.status === 'running' ? [...m.calls, { name: String(e.name), input: e.input }] : m.calls,
            }));
          } else if (e.type === 'data') patch(botId, (m) => ({ ...m, cards: [...m.cards, { tool: String(e.tool), data: e.data }] }));
          else if (e.type === 'error') patch(botId, (m) => ({ ...m, error: String(e.message) }));
          else if (e.type === 'done') patch(botId, (m) => ({ ...m, done: true }));
        }
      }
      patch(botId, (m) => ({ ...m, done: true }));
    } catch {
      patch(botId, (m) => ({ ...m, error: 'Lost the connection. Try again.', done: true }));
    } finally {
      setBusy(false);
    }
  }

  function pick(option: MenuOption) {
    setMenuOpen(false);
    if (!option.edit) {
      void send(option.question);
      return;
    }
    // Put the question in the box and select the first blank, so the player just types over it.
    setInput(option.question);
    setTimeout(() => {
      const el = areaRef.current;
      if (!el) return;
      el.focus();
      const i = option.question.indexOf('___');
      if (i >= 0) el.setSelectionRange(i, i + 3);
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
    }, 50);
  }

  function saveCode() {
    const c = codeDraft.trim();
    if (!c) return;
    try {
      localStorage.setItem(CODE_KEY, c);
    } catch {}
    setCode(c);
    setCodeError('');
    setCodeDraft('');
  }

  if (code === null) return <main className={styles.page} />;

  if (!code) {
    return (
      <main className={styles.page}>
        <div className={styles.gate}>
          <h1 className={styles.title}>Ask</h1>
          <p className={styles.sub}>Private test. Enter the access code.</p>
          <input
            className={styles.codeInput}
            type="password"
            autoComplete="off"
            value={codeDraft}
            onChange={(e) => setCodeDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && saveCode()}
            placeholder="Access code"
            aria-label="Access code"
          />
          {codeError ? <p className={styles.err}>{codeError}</p> : null}
          <button className="btn btn--primary" onClick={saveCode} disabled={!codeDraft.trim()}>
            Continue
          </button>
        </div>
      </main>
    );
  }

  const last = msgs[msgs.length - 1];
  const followups = last && last.role === 'assistant' && last.done && !last.error ? followupsOf(last.text) : [];

  return (
    <main className={styles.page}>
      <header className={styles.head}>
        <button className={styles.menuBtn} onClick={() => setMenuOpen(true)} aria-label="Open the menu of topics" aria-expanded={menuOpen}>
          <span /> <span /> <span />
        </button>
        <h1 className={styles.title}>Ask</h1>
        {msgs.length > 0 ? (
          <button className={styles.ghost} onClick={() => !busy && setMsgs([])} disabled={busy}>
            New chat
          </button>
        ) : null}
      </header>
      {testMode ? <p className={styles.banner}>Test mode: scripted answers from real data, not the AI. It only recognises a few kinds of question.</p> : null}

      {msgs.length === 0 ? (
        <section className={styles.empty}>
          <p>What do you want to know?</p>
          <button className={styles.hint} onClick={() => setMenuOpen(true)}>
            Browse ideas by topic
          </button>
        </section>
      ) : (
        <section className={styles.thread} aria-live="polite">
          {msgs.map((m) =>
            m.role === 'user' ? (
              <div key={m.id} className={styles.user}>
                {m.text}
              </div>
            ) : (
              <div key={m.id} className={styles.bot}>
                {m.tools.map((t) => (
                  <div key={t.id} className={`${styles.tool} ${t.status === 'running' ? styles.toolRunning : ''}`}>
                    {t.status === 'running' ? '⏳' : t.status === 'error' ? '⚠️' : '✓'} {t.label}
                  </div>
                ))}
                {m.cards.map((c, i) => (
                  <AskCard key={`${c.tool}-${i}`} tool={c.tool} data={c.data} />
                ))}
                {m.text ? (
                  <div className={styles.md}>
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        a: ({ href, children }) => (
                          <a href={href} target="_blank" rel="noreferrer">
                            {children}
                          </a>
                        ),
                        table: ({ children }) => (
                          <div className={styles.tableWrap}>
                            <table>{children}</table>
                          </div>
                        ),
                      }}
                    >
                      {visibleText(m.text)}
                    </ReactMarkdown>
                  </div>
                ) : !m.error && m.tools.length === 0 ? (
                  <div className={styles.tool}>Thinking…</div>
                ) : null}
                {m.error ? <p className={styles.err}>{m.error}</p> : null}
              </div>
            )
          )}
          {followups.length > 0 ? (
            <div className={styles.followups}>
              {followups.map((f) => (
                <button key={f} className="chip" onClick={() => send(f)} disabled={busy}>
                  {f}
                </button>
              ))}
            </div>
          ) : null}
          <div ref={endRef} className={styles.end} />
        </section>
      )}

      <form
        className={styles.composer}
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <textarea
          ref={areaRef}
          className={styles.input}
          rows={1}
          value={input}
          placeholder="Ask about cuts, entries, points…"
          aria-label="Your question"
          onChange={(e) => {
            setInput(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send(input);
            }
          }}
        />
        <button className="btn btn--primary" type="submit" disabled={busy || !input.trim()}>
          Send
        </button>
      </form>

      {menuOpen ? (
        <div className={styles.overlay} onClick={() => setMenuOpen(false)}>
          <aside className={styles.drawer} role="dialog" aria-label="Topics" onClick={(e) => e.stopPropagation()}>
            <div className={styles.drawerHead}>
              <strong>Ideas</strong>
              <button ref={closeRef} className={styles.close} onClick={() => setMenuOpen(false)} aria-label="Close menu">
                ✕
              </button>
            </div>
            <nav className={styles.cats}>
              {MENU.map((c) => {
                const open = openCat === c.id;
                return (
                  <div key={c.id} className={styles.cat}>
                    <button className={styles.catBtn} aria-expanded={open} onClick={() => setOpenCat(open ? null : c.id)}>
                      <span>
                        <strong>{c.title}</strong>
                        <small>{c.blurb}</small>
                      </span>
                      <i className={open ? styles.chevOpen : styles.chev} aria-hidden>
                        ›
                      </i>
                    </button>
                    {open ? (
                      <ul className={styles.opts}>
                        {c.options.map((o) => (
                          <li key={o.label}>
                            <button onClick={() => pick(o)} disabled={busy && !o.edit}>
                              {o.label}
                              {o.edit ? <span className={styles.editMark}>edit</span> : null}
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                );
              })}
            </nav>
            <p className={styles.drawerFoot}>You can also type any question, and ask follow-ups.</p>
          </aside>
        </div>
      ) : null}
    </main>
  );
}
