import type { ReactNode } from 'react';

export interface ActiveFilter {
  name: string;
  label: string;
  value: string;
}

/**
 * The same filter bar on every dashboard: the filter controls, then the filters in effect,
 * each removable, and one button to clear them all.
 */
export function FilterBar({
  active,
  onClear,
  children,
}: {
  active: ActiveFilter[];
  onClear: (names: string[]) => void;
  children: ReactNode;
}) {
  return (
    <div className="filter-bar no-print">
      <div className="toolbar">{children}</div>
      {active.length > 0 && (
        <div className="filter-chips" aria-label="Filters in effect" role="group">
          {active.map((f) => (
            <button
              key={f.name}
              type="button"
              className="filter-chip"
              onClick={() => onClear([f.name])}
            >
              {f.label}: {f.value}
              <span aria-hidden="true" className="filter-chip-x">
                ×
              </span>
              <span className="visually-hidden">, remove</span>
            </button>
          ))}
          <button
            type="button"
            className="button-quiet"
            onClick={() => onClear(active.map((f) => f.name))}
          >
            Clear filters
          </button>
        </div>
      )}
    </div>
  );
}
