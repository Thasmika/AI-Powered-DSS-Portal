import { Link } from 'react-router';
import { STATUS_COLORS } from './colors.ts';

export interface PipelineItem {
  key: string;
  label: string;
  total: number;
  /** Part of the total shown in red with its own label. */
  overSla: number;
  to?: string;
}

/** Horizontal bars, one per stage (BRS 5.6 element 3). Each bar opens its list. */
export function StagePipeline({ items, noun = 'open' }: { items: PipelineItem[]; noun?: string }) {
  const max = Math.max(1, ...items.map((i) => i.total));
  return (
    <ul className="pipeline">
      {items.map((item) => {
        const bar = (
          <>
            <span className="pipeline-label">{item.label}</span>
            <span className="pipeline-track" aria-hidden="true">
              <span
                className="pipeline-fill"
                style={{
                  width: `${(item.total / max) * 100}%`,
                  background: `linear-gradient(to right, ${STATUS_COLORS.overSla} ${
                    item.total ? (item.overSla / item.total) * 100 : 0
                  }%, ${STATUS_COLORS.inProgress} 0)`,
                }}
              />
            </span>
            <span className="pipeline-count">
              {item.total} {noun}
              {item.overSla > 0 && <span className="pipeline-over">, {item.overSla} over SLA</span>}
            </span>
          </>
        );
        return (
          <li key={item.key}>
            {item.to ? (
              <Link to={item.to} className="pipeline-row">
                {bar}
              </Link>
            ) : (
              <div className="pipeline-row">{bar}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
