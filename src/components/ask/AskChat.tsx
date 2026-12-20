'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import styles from './AskChat.module.css';
import { AskCard } from './AskCards';
import {
  BallMark, IconArrowDown, IconArrowUp, IconCheck, IconChevron, IconClose, IconCopy, IconMenu, IconNewChat, IconPencil, IconRetry, IconStop, TOPIC_ICONS,
} from './AskIcons';
import { menuFor, type MenuOption } from './menu';

type ToolState = { id: string; label: string; status: 'running' | 'done' | 'error' };
type Call = { name: string; input: unknown };
type Card = { tool: string; data: unknown };
type Msg = { id: string; role: 'user' | 'assistant'; text: string; tools: ToolState[]; calls: Call[]; cards: Card[]; error?: string; done?: boolean };

const CODE_KEY = 'tc_ask_code';
// Agreed (once, per device) to questions being sent to an AI service. Bump the suffix if the wording changes.
const CONSENT_KEY = 'tc_ask_ai_consent_v1';
const NEXT_LINE = /\n*NEXT:[^\n]*$/;

/** The answer without its trailing follow-up line (also hides a half-streamed one). */
const visibleText = (text: string) => text.replace(/\n*NEXT:[\s\S]*$/, '').trimEnd();
const followupsOf = (text: string): string[] => {
  const m = NEXT_LINE.exec(text.trimEnd());
  // a button shows plain words: keep a link's text, drop its address
  return m ? m[0].replace(/^\s*NEXT:\s*/, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').split('|').map((s) => s.trim()).filter(Boolean).slice(0, 3) : [];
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

/**
 * byAccount: the server already recognised an allowed signed-in account, so no access code is asked for.
 * owner: the full version with the saved ranking profile; otherwise the points topics are left out.
 */
export default function AskChat({ testMode, byAccount, owner = true }: { testMode: boolean; byAccount: boolean; owner?: boolean }) {
  const menu = menuFor(owner);
  const [consent, setConsent] = useState<boolean | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [codeDraft, setCodeDraft] = useState('');
  const [codeError, setCodeError] = useState('');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [openCat, setOpenCat] = useState<string | null>(null);
  const [showJump, setShowJump] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      setCode(localStorage.getItem(CODE_KEY) ?? '');
      setConsent(localStorage.getItem(CONSENT_KEY) === '1');
    } catch {
      setCode('');
      setConsent(false);
    }
  }, []);

  // Follow the answer as it streams, but only while the reader has not scrolled up to read something.
  useEffect(() => {
    const el = scrollerRef.current;
    if (el && stickRef.current) el.scrollTo({ top: el.scrollHeight, behavior: busy ? 'auto' : 'smooth' });
  }, [msgs, busy]);

  useEffect(() => {
    if (!menuOpen) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const onScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickRef.current = gap < 140;
    setShowJump(gap > 260);
  }, []);

  const jump = () => {
    stickRef.current = true;
    scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight, behavior: 'smooth' });
  };

  const patch = useCallback((id: string, fn: (m: Msg) => Msg) => setMsgs((all) => all.map((m) => (m.id === id ? fn(m) : m))), []);

  async function send(raw: string, base: Msg[] = msgs) {
    const question = raw.trim();
    if (!question || busy || (!byAccount && !code) || (byAccount && !consent)) return;
    const history = [...base.filter((m) => !m.error), { role: 'user' as const, text: question, calls: [] as Call[], tools: [], cards: [], id: '' }]
      .map((m) => ({ role: m.role, content: m.role === 'assistant' ? historyText(m as Msg) : m.text }))
      .filter((m) => m.content)
      .slice(-12);
    while (history.length && history[0].role !== 'user') history.shift();

    const userMsg: Msg = { id: uid(), role: 'user', text: question, tools: [], calls: [], cards: [] };
    const botId = uid();
    setMsgs([...base, userMsg, { id: botId, role: 'assistant', text: '', tools: [], calls: [], cards: [] }]);
    setInput('');
    setBusy(true);
    stickRef.current = true;
    if (areaRef.current) areaRef.current.style.height = 'auto';

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(code ? { 'x-ask-code': code } : {}) },
        body: JSON.stringify({ messages: history }),
        signal: controller.signal,
      });
      if (res.status === 401 && !byAccount) {
        try {
          localStorage.removeItem(CODE_KEY);
        } catch {}
        setCode('');
        setCodeError('That code was not accepted. Enter it again.');
        setMsgs(base);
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
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') patch(botId, (m) => ({ ...m, done: true }));
      else patch(botId, (m) => ({ ...m, error: 'Lost the connection. Try again.', done: true }));
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  }

  const stop = () => abortRef.current?.abort();

  function retry(botId: string) {
    const i = msgs.findIndex((m) => m.id === botId);
    const question = msgs[i - 1]?.text;
    if (i < 1 || !question || busy) return;
    void send(question, msgs.slice(0, i - 1));
  }

  async function copy(m: Msg) {
    try {
      await navigator.clipboard.writeText(visibleText(m.text));
      setCopied(m.id);
      setTimeout(() => setCopied((c) => (c === m.id ? null : c)), 1600);
    } catch {}
  }

  function openMenu(cat?: string) {
    if (cat) setOpenCat(cat);
    setMenuOpen(true);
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
      el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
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

  function newChat() {
    if (busy) return;
    setMsgs([]);
    setInput('');
    stickRef.current = true;
  }

  if (code === null || consent === null) return <main className={styles.shell} />;

  if (byAccount && !consent) {
    return (
      <main className={styles.shell}>
        <div className={styles.gate}>
          <BallMark size={52} />
          <h1 className={styles.gateTitle}>Ask TennisCuts</h1>
          <p className={styles.gateSub}>
            Ask uses AI. What you type is sent to Anthropic&apos;s Claude to write the answer, so please don&apos;t include anything private.{' '}
            <a href="/privacy" target="_blank" rel="noreferrer">Privacy policy</a>
          </p>
          <button
            className={styles.gateBtn}
            onClick={() => {
              try {
                localStorage.setItem(CONSENT_KEY, '1');
              } catch {}
              setConsent(true);
            }}
          >
            Agree and continue
          </button>
        </div>
      </main>
    );
  }

  if (!byAccount && !code) {
    return (
      <main className={styles.shell}>
        <div className={styles.gate}>
          <BallMark size={52} />
          <h1 className={styles.gateTitle}>Ask TennisCuts</h1>
          <p className={styles.gateSub}>Private test. Enter the access code to continue.</p>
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
          <button className={styles.gateBtn} onClick={saveCode} disabled={!codeDraft.trim()}>
            Continue
          </button>
        </div>
      </main>
    );
  }

  const last = msgs[msgs.length - 1];
  const followups = last && last.role === 'assistant' && last.done && !last.error && !busy ? followupsOf(last.text) : [];

  return (
    <main className={styles.shell}>
      <header className={styles.head}>
        <button className={styles.iconBtn} onClick={() => openMenu()} aria-label="Open topics and ideas" aria-expanded={menuOpen}>
          <IconMenu size={21} />
        </button>
        <div className={styles.headTitle}>
          <h1>Ask</h1>
          <span>{testMode ? 'Test mode' : 'Real cuts, real data'}</span>
        </div>
        <button className={styles.newBtn} onClick={newChat} disabled={busy || msgs.length === 0} aria-label="Start a new chat">
          <IconNewChat size={18} />
          <span>New chat</span>
        </button>
      </header>

      <div className={styles.scroller} ref={scrollerRef} onScroll={onScroll}>
        {msgs.length === 0 ? (
          <section className={styles.empty}>
            <BallMark size={60} className={styles.emptyMark} />
            <h2>What do you want to know?</h2>
            <p>Entries, cuts, points and deadlines, straight from TennisCuts data.</p>
            {testMode ? <span className={styles.testPill}>Test mode: scripted answers, not the AI</span> : null}
            <div className={styles.topicRow} role="list" aria-label="Topics">
              {menu.map((c) => {
                const Icon = TOPIC_ICONS[c.id];
                return (
                  <button key={c.id} role="listitem" className={styles.topicChip} onClick={() => openMenu(c.id)}>
                    {Icon ? <Icon size={16} /> : null}
                    {c.title}
                  </button>
                );
              })}
            </div>
          </section>
        ) : (
          <section className={styles.thread} aria-live="polite">
            {testMode ? <span className={styles.testPill}>Test mode: scripted answers, not the AI</span> : null}
            {msgs.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className={`${styles.row} ${styles.rowUser}`}>
                  <div className={styles.user}>{m.text}</div>
                </div>
              ) : (
                <div key={m.id} className={`${styles.row} ${styles.rowBot}`}>
                  <BallMark size={28} className={styles.avatar} />
                  <div className={styles.botBody}>
                    {m.tools.map((t) => (
                      <div key={t.id} className={`${styles.tool} ${t.status === 'running' ? styles.toolRunning : ''}`}>
                        {t.status === 'running' ? <span className={styles.spinner} /> : t.status === 'error' ? <span className={styles.toolErr}>!</span> : <IconCheck size={14} />}
                        {t.label}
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
                    ) : !m.error && !m.done ? (
                      <div className={styles.dots} aria-label="Working on it">
                        <i />
                        <i />
                        <i />
                      </div>
                    ) : null}
                    {m.error ? (
                      <div className={styles.errBox} role="alert">
                        <span>{m.error}</span>
                        <button onClick={() => retry(m.id)} disabled={busy}>
                          <IconRetry size={15} /> Try again
                        </button>
                      </div>
                    ) : null}
                    {m.done && m.text && !m.error ? (
                      <div className={styles.actions}>
                        <button onClick={() => copy(m)} aria-label="Copy this answer">
                          {copied === m.id ? <IconCheck size={15} /> : <IconCopy size={15} />}
                          {copied === m.id ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>
              )
            )}
            <div className={styles.endSpace} />
          </section>
        )}
      </div>

      <div className={styles.dock}>
        {showJump ? (
          <button className={styles.jump} onClick={jump} aria-label="Jump to the latest message">
            <IconArrowDown size={18} />
          </button>
        ) : null}
        {followups.length > 0 ? (
          <div className={styles.followups} role="list" aria-label="Suggested follow-ups">
            {followups.map((f) => (
              <button key={f} role="listitem" className={styles.followChip} onClick={() => send(f)}>
                {f}
              </button>
            ))}
          </div>
        ) : null}
        <form
          className={styles.composer}
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void send(input);
          }}
        >
          <textarea
            ref={areaRef}
            className={styles.input}
            rows={1}
            value={input}
            placeholder="Ask about cuts, entries, points…"
            aria-label="Your question"
            enterKeyHint="send"
            onChange={(e) => {
              setInput(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 150)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (!busy) void send(input);
              }
            }}
          />
          {busy ? (
            <button className={`${styles.send} ${styles.stop}`} type="button" onClick={stop} aria-label="Stop answering">
              <IconStop size={18} />
            </button>
          ) : (
            <button className={styles.send} type="submit" disabled={!input.trim()} aria-label="Send">
              <IconArrowUp size={19} />
            </button>
          )}
        </form>
      </div>

      {menuOpen ? (
        <div className={styles.overlay} onClick={() => setMenuOpen(false)}>
          <aside className={styles.drawer} role="dialog" aria-modal="true" aria-label="Topics and ideas" onClick={(e) => e.stopPropagation()}>
            <div className={styles.drawerHead}>
              <div>
                <strong>Ideas</strong>
                <span>Pick a question, or just type your own.</span>
              </div>
              <button ref={closeRef} className={styles.iconBtn} onClick={() => setMenuOpen(false)} aria-label="Close">
                <IconClose size={19} />
              </button>
            </div>
            <nav className={styles.cats}>
              {menu.map((c) => {
                const open = openCat === c.id;
                const Icon = TOPIC_ICONS[c.id];
                return (
                  <div key={c.id} className={`${styles.cat} ${open ? styles.catOpen : ''}`}>
                    <button className={styles.catBtn} aria-expanded={open} onClick={() => setOpenCat(open ? null : c.id)}>
                      <span className={styles.catIcon}>{Icon ? <Icon size={19} /> : null}</span>
                      <span className={styles.catText}>
                        <strong>{c.title}</strong>
                        <small>{c.blurb}</small>
                      </span>
                      <IconChevron size={18} className={open ? styles.chevOpen : styles.chev} />
                    </button>
                    {open ? (
                      <ul className={styles.opts}>
                        {c.options.map((o) => (
                          <li key={o.label}>
                            <button onClick={() => pick(o)} disabled={busy && !o.edit}>
                              <span>{o.label}</span>
                              {o.edit ? (
                                <span className={styles.editMark}>
                                  <IconPencil size={12} /> fill in
                                </span>
                              ) : (
                                <IconChevron size={16} className={styles.optGo} />
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                );
              })}
            </nav>
          </aside>
        </div>
      ) : null}
    </main>
  );
}
