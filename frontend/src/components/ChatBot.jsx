import { Fragment, useEffect, useRef, useState } from 'react';
import { api, streamApi } from '../api.js';

/** Suggested questions per module (the "suggestion" chips shown in an empty chat). */
const SUGGESTIONS = {
  home: [
    'Give me a quick summary of today’s warehouse utilization',
    'Which module should I use to analyse warehouse space?',
    'Which DCs are close to full capacity?',
  ],
  m1: [
    'Summarise this report in 5 bullet points',
    'Which DCs are over 90% utilization?',
    'Where is the most free sellable space?',
    'How has EGF utilization changed over the last 30 days?',
    'What is today’s opportunity cost and where does it come from?',
    'Suggest where to move overflow stock from Kandana DC',
  ],
  forecast: [
    'Summarise this forecast in 5 bullet points',
    'In which month does storage peak, and why?',
    'How much inbound comes from MS/DP/LB vs long term?',
    'Which months have no outbound data?',
    'What was left out of the report and how much?',
    'Compare this forecast with the previous one',
  ],
  ot: [
    'Summarise this month in 5 bullet points',
    'Which sites did not recover their OT cost, and by how much?',
    'Which sites have not entered their figures yet?',
    'How has OT recovery changed over the last 12 months?',
    'What is the biggest OT cost item at each site?',
    'Compare demurrage cost and recovery for EGF this year',
  ],
  m2: [
    'What should I type so the SOP is complete?',
    'What is still missing in this SOP?',
    'Summarise the inbound procedure of this SOP',
    'Which steps have no time measurement?',
    'How does a pharma SOP differ from an apparel SOP?',
  ],
};

const memory = {}; // chat history per module, kept while the page is open

/* ---------- tiny markdown renderer (bold, code, lists, tables, headings) ---------- */
function inline(text) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|_[^_]+_)/g);
  return parts.map((p, i) => {
    if (/^\*\*[^*]+\*\*$/.test(p)) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (/^`[^`]+`$/.test(p)) return <code key={i}>{p.slice(1, -1)}</code>;
    if (/^_[^_]+_$/.test(p)) return <em key={i}>{p.slice(1, -1)}</em>;
    return <Fragment key={i}>{p}</Fragment>;
  });
}

function Markdown({ text }) {
  const lines = text.split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
      const cells = rows.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r)).map((r) => r.trim().slice(1, -1).split('|').map((c) => c.trim()));
      const [head, ...body] = cells;
      out.push(
        <div className="md-table" key={`t${i}`}>
          <table>
            <thead>
              <tr>{head.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr>
            </thead>
            <tbody>
              {body.map((r, k) => (
                <tr key={k}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }
    if (/^\s*([-*•]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*•]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*•]|\d+\.)\s+/, ''));
      const L = ordered ? 'ol' : 'ul';
      out.push(<L key={`l${i}`}>{items.map((it, k) => <li key={k}>{inline(it)}</li>)}</L>);
      continue;
    }
    const h = line.match(/^#{1,4}\s+(.*)/);
    if (h) out.push(<h5 key={`h${i}`}>{inline(h[1])}</h5>);
    else if (line.trim()) out.push(<p key={`p${i}`}>{inline(line)}</p>);
    i++;
  }
  return <div className="md">{out}</div>;
}

const Spark = ({ size = 20 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
    <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
  </svg>
);

/**
 * Floating AI assistant. `module` selects which module's data the assistant answers from;
 * `reportId` (optional) focuses it on the report being viewed.
 */
export default function ChatBot({ module = 'home', moduleTitle = 'DSS Portal', reportId = null }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState(() => memory[module] || []);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const abortRef = useRef(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    setMessages(memory[module] || []);
  }, [module]);
  useEffect(() => {
    memory[module] = messages;
  }, [module, messages]);
  useEffect(() => {
    if (open && !status) api('/chat/status').then(setStatus).catch(() => {});
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open, status]);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, open]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const ask = async (q) => {
    const question = q.trim();
    if (!question || busy) return;
    const history = [...messages.filter((m) => !m.error), { role: 'user', content: question }];
    setMessages([...history, { role: 'assistant', content: '', pending: true }]);
    setInput('');
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let answer = '';
    const update = (patch) =>
      setMessages((ms) => {
        const copy = ms.slice();
        copy[copy.length - 1] = { ...copy[copy.length - 1], ...patch };
        return copy;
      });
    try {
      await streamApi(
        '/chat',
        { module, reportId, messages: history.map(({ role, content }) => ({ role, content })) },
        (ev) => {
          if (ev.type === 'text') {
            answer += ev.text;
            update({ content: answer });
          } else if (ev.type === 'error') {
            update({ content: answer || ev.error, error: !answer, pending: false });
          }
        },
        ctrl.signal
      );
      update({ pending: false });
    } catch (e) {
      update({ content: e.message, error: true, pending: false });
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const stop = () => abortRef.current?.abort();
  const clear = () => {
    stop();
    setMessages([]);
  };
  const suggestions = SUGGESTIONS[module] || SUGGESTIONS.home;

  return (
    <div className="no-print">
      {!open && (
        <button className="chat-fab" onClick={() => setOpen(true)} aria-label="Open AI Assistant">
          <Spark size={20} />
          <span>AI Assistant</span>
        </button>
      )}
      {open && (
        <section className="chat-panel" aria-label="AI Assistant">
          <header className="chat-head">
            <div className="chat-avatar">
              <Spark />
            </div>
            <div className="chat-title">
              <strong>DSS AI Assistant</strong>
              <span>{moduleTitle}{reportId ? ' · this report' : ''}</span>
            </div>
            {messages.length > 0 && (
              <button className="chat-icon" onClick={clear} title="New chat">
                ↺
              </button>
            )}
            <button className="chat-icon" onClick={() => setOpen(false)} title="Close">
              ✕
            </button>
          </header>

          <div className="chat-list" ref={listRef}>
            {messages.length === 0 && (
              <div className="chat-empty">
                <div className="chat-hello">
                  <Spark size={26} />
                </div>
                <h4>Ask about your logistics data</h4>
                <p>I answer from {module === 'home' ? 'the latest portal data' : `${moduleTitle} data`}: {module === 'forecast' ? 'inbound, outbound and storage forecasts, assumptions and notes' : 'utilization, sellable space, trends and commitments'}.</p>
                {status && !status.configured && (
                  <div className="chat-warn">The assistant needs a Claude API key. An admin must add ANTHROPIC_API_KEY to backend/.env and restart the portal.</div>
                )}
                <div className="chat-suggest">
                  {suggestions.map((s) => (
                    <button key={s} onClick={() => ask(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`chat-msg ${m.role} ${m.error ? 'err' : ''}`}>
                {m.role === 'assistant' && m.pending && !m.content ? (
                  <span className="typing">
                    <i />
                    <i />
                    <i />
                  </span>
                ) : m.role === 'assistant' && !m.error ? (
                  <Markdown text={m.content} />
                ) : (
                  m.content
                )}
              </div>
            ))}
          </div>

          <form
            className="chat-input"
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
          >
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              placeholder="Ask about utilization, space, trends…"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  ask(input);
                }
              }}
            />
            {busy ? (
              <button type="button" className="chat-send stop" onClick={stop} title="Stop">
                ■
              </button>
            ) : (
              <button type="submit" className="chat-send" disabled={!input.trim()} title="Send">
                ➤
              </button>
            )}
          </form>
          <p className="chat-foot">AI answers can be wrong. Check important figures in the report.</p>
        </section>
      )}
    </div>
  );
}
