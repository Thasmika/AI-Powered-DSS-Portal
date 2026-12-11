import { useEffect, useState } from 'react';
import type { ApiHealth, DatabaseHealth } from '@dss/shared';
import { API_BASE } from '../api/base.ts';

type CheckResult =
  { state: 'loading' } | { state: 'ok'; detail: string } | { state: 'error'; detail: string };

const CHECKS = [
  { label: 'API server', url: `${API_BASE}/health` },
  { label: 'Database (MySQL)', url: `${API_BASE}/health/db` },
];

const LABELS: Record<CheckResult['state'], string> = {
  loading: 'Checking…',
  ok: 'Healthy',
  error: 'Problem',
};

async function runCheck(url: string): Promise<CheckResult> {
  try {
    const response = await fetch(url);
    const body = (await response.json()) as ApiHealth | DatabaseHealth;
    if (response.ok && body.status === 'ok') {
      return { state: 'ok', detail: JSON.stringify(body) };
    }
    return { state: 'error', detail: `Server answered with code ${response.status}` };
  } catch {
    return { state: 'error', detail: 'The API could not be reached' };
  }
}

/** The Step 1 status page, moved to /admin/system for administrators (N-18). */
export function SystemStatusPage() {
  const [results, setResults] = useState<CheckResult[]>(CHECKS.map(() => ({ state: 'loading' })));
  const [refreshCount, setRefreshCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    Promise.all(CHECKS.map((check) => runCheck(check.url))).then((newResults) => {
      if (!cancelled) setResults(newResults);
    });
    return () => {
      cancelled = true;
    };
  }, [refreshCount]);

  function refresh() {
    setResults(CHECKS.map(() => ({ state: 'loading' })));
    setRefreshCount((count) => count + 1);
  }

  return (
    <section>
      <h1>System status</h1>
      <ul className="checks">
        {CHECKS.map((check, index) => {
          const result = results[index];
          return (
            <li key={check.url} className="check">
              <div>
                <strong>{check.label}</strong>
                {result.state !== 'loading' && <div className="field-hint">{result.detail}</div>}
              </div>
              <span className={`status status-${result.state}`}>{LABELS[result.state]}</span>
            </li>
          );
        })}
      </ul>
      <button type="button" className="button-secondary" onClick={refresh}>
        Check again
      </button>
    </section>
  );
}
