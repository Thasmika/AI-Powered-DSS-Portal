/**
 * Live view of the LangGraph SOP agent: prepare → analyse → customize (loops per section) → review.
 * events: [{ node, label, text }] streamed from /api/sop/generate.
 */
const NODES = [
  { key: 'prepare', title: 'Build skeleton', sub: 'Template + your form', ai: false },
  { key: 'analyse', title: 'Read your details', sub: 'Requirements, volumes, KPIs', ai: true },
  { key: 'customize', title: 'Adapt procedures', sub: 'One section at a time', ai: true },
  { key: 'review', title: 'Check & list gaps', sub: 'Owners, numbering, missing values', ai: false },
];

export default function AgentFlow({ events, done, error, ai, model }) {
  const seen = new Set(events.map((e) => e.node));
  const last = events[events.length - 1]?.node;
  const lastIndex = NODES.findIndex((n) => n.key === last);

  const state = (n, i) => {
    if (seen.has(n.key)) return n.key === last && !done && !error && n.key !== 'review' ? 'active' : 'done';
    if (n.ai && !ai) return 'skip';
    if (error) return i === lastIndex + 1 ? 'fail' : 'todo';
    if (i === lastIndex + 1 || (lastIndex === -1 && i === 0)) return 'active';
    if (n.ai === true && seen.has('review')) return 'skip';
    return 'todo';
  };

  return (
    <div className="agent">
      <div className="agent-head">
        <div className="agent-orb">
          {done ? '✓' : error ? '!' : <span className="spinner light" />}
        </div>
        <div>
          <h3>{done ? 'SOP ready – opening the editor…' : error ? 'The agent stopped' : 'The AI agent is writing your SOP'}</h3>
          <p className="muted">{error || (ai ? `LangGraph agent · ${model || 'Claude'}` : 'Template mode (no AI): building from the standard template')}</p>
        </div>
      </div>

      <ol className="flow">
        {NODES.map((n, i) => {
          const s = state(n, i);
          return (
            <li key={n.key} className={`flow-node ${s}`}>
              <span className="flow-dot">{s === 'done' ? '✓' : s === 'skip' ? '–' : s === 'fail' ? '!' : i + 1}</span>
              <div>
                <strong>
                  {n.title}
                  {n.ai && <em className="ai-tag">AI</em>}
                  {n.key === 'customize' && <em className="loop-tag">⟲ loop</em>}
                </strong>
                <span>{s === 'skip' ? 'Skipped' : n.sub}</span>
              </div>
            </li>
          );
        })}
      </ol>

      <ul className="agent-log">
        {events.map((e, i) => (
          <li key={i}>
            <span className={`log-node ${e.node}`}>{e.label}</span>
            {e.text}
          </li>
        ))}
        {!done && !error && (
          <li className="log-wait">
            <span className="typing">
              <i />
              <i />
              <i />
            </span>
          </li>
        )}
      </ul>
    </div>
  );
}
