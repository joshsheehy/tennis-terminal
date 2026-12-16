'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import styles from './AskChat.module.css';

type ToolState = { id: string; label: string; status: 'running' | 'done' | 'error' };
type Msg = { id: string; role: 'user' | 'assistant'; text: string; tools: ToolState[]; error?: string; done?: boolean };

const STARTERS = [
  { title: 'What would I get into?', sub: 'The next two months, singles and doubles', q: 'Which Challengers over the next two months would I get into?' },
  { title: 'What am I defending?', sub: 'Points dropping, month by month', q: 'What am I defending?' },
  { title: 'Plan my season', sub: 'A realistic 2027 schedule', q: 'Plan my 2027 season.' },
  { title: 'Try any ranking', sub: 'Check events at a ranking you type', q: "I'm ranked 300 in singles. Which Challengers in January would I get into?" },
  { title: 'How hard is it to get in?', sub: 'Cuts by level and surface', q: 'What was the lowest ATP 250 singles qualifying cut last year?' },
  { title: 'Partner math', sub: 'Team ranking and entry', q: 'My partner is ranked 150. What can we get into in March?' },
];

const CODE_KEY = 'tc_ask_code';
const NEXT_LINE = /\n*NEXT:[^\n]*$/;

/** The answer without its trailing follow-up line (also hides a half-streamed one). */
const visibleText = (text: string) => text.replace(/\n*NEXT:[\s\S]*$/, '').trimEnd();
const followupsOf = (text: string): string[] => {
  const m = NEXT_LINE.exec(text.trimEnd());
  return m ? m[0].replace(/^\s*NEXT:\s*/, '').split('|').map((s) => s.trim()).filter(Boolean).slice(0, 3) : [];
};
const uid = () => Math.random().toString(36).slice(2, 10);

export default function AskChat({ testMode }: { testMode: boolean }) {
  const [code, setCode] = useState<string | null>(null);
  const [codeDraft, setCodeDraft] = useState('');
  const [codeError, setCodeError] = useState('');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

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

  const patch = useCallback((id: string, fn: (m: Msg) => Msg) => setMsgs((all) => all.map((m) => (m.id === id ? fn(m) : m))), []);

  async function send(raw: string) {
    const question = raw.trim();
    if (!question || busy || !code) return;
    const history = [...msgs.filter((m) => !m.error), { role: 'user' as const, text: question }]
      .map((m) => ({ role: m.role, content: m.role === 'assistant' ? visibleText(m.text) : m.text }))
      .filter((m) => m.content)
      .slice(-12);
    while (history.length && history[0].role !== 'user') history.shift();

    const userMsg: Msg = { id: uid(), role: 'user', text: question, tools: [] };
    const botId = uid();
    setMsgs((all) => [...all, userMsg, { id: botId, role: 'assistant', text: '', tools: [] }]);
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
            patch(botId, (m) => ({ ...m, tools: m.tools.some((x) => x.id === t.id) ? m.tools.map((x) => (x.id === t.id ? t : x)) : [...m.tools, t] }));
          } else if (e.type === 'error') patch(botId, (m) => ({ ...m, error: String(e.message) }));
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
        <div>
          <h1 className={styles.title}>Ask</h1>
          <p className={styles.sub}>Entry cuts, what you would get into, points and your schedule.</p>
        </div>
        {msgs.length > 0 ? (
          <button className={styles.ghost} onClick={() => !busy && setMsgs([])} disabled={busy}>
            New chat
          </button>
        ) : null}
      </header>
      {testMode ? <p className={styles.banner}>Test mode: answers are scripted from real data, not the AI.</p> : null}

      {msgs.length === 0 ? (
        <section className={styles.starters} aria-label="Things you can ask">
          {STARTERS.map((s) => (
            <button key={s.title} className={styles.starter} onClick={() => send(s.q)} disabled={busy}>
              <strong>{s.title}</strong>
              <span>{s.sub}</span>
            </button>
          ))}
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
          send(input);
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
              send(input);
            }
          }}
        />
        <button className="btn btn--primary" type="submit" disabled={busy || !input.trim()}>
          Send
        </button>
      </form>
    </main>
  );
}
