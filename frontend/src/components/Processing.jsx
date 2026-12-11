import { useEffect, useState } from 'react';
import Scene3D from './Scene3D.jsx';

const STEPS = [
  'Uploading the Summary sheet',
  'Reading CBM figures for every DC',
  'Calculating utilization & sellable space',
  'Building charts and trend lines',
  'Saving the Result Report',
];

/**
 * Full-screen 3D processing overlay shown while a report is generated.
 * Steps advance on a timer and wait on the last one until `done` is true.
 */
export default function Processing({ done = false, fileName }) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (done) {
      setStep(STEPS.length);
      return undefined;
    }
    const id = setInterval(() => setStep((s) => Math.min(s + 1, STEPS.length - 1)), 650);
    return () => clearInterval(id);
  }, [done]);

  const pctDone = Math.round((Math.min(step, STEPS.length) / STEPS.length) * 100);

  return (
    <div className="processing" role="status" aria-live="polite">
      <div className="processing-card">
        <Scene3D variant="processing" className="processing-scene" />
        <div className="processing-body">
          <p className="eyebrow">Logistics analysis in progress</p>
          <h2>{done ? 'Report ready' : 'Generating Result Report…'}</h2>
          {fileName && <p className="muted">{fileName}</p>}
          <div className="processing-bar">
            <span style={{ width: `${done ? 100 : Math.max(8, pctDone)}%` }} />
          </div>
          <ol className="processing-steps">
            {STEPS.map((s, i) => (
              <li key={s} className={i < step ? 'done' : i === step ? 'now' : ''}>
                <span className="dot">{i < step ? '✓' : i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
