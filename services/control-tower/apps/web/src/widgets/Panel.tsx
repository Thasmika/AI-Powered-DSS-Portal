import type { ReactNode } from 'react';

/** A titled box on a dashboard page; `wide` spans the whole grid row. */
export function Panel({
  title,
  action,
  wide,
  children,
}: {
  title: string;
  action?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={`panel${wide ? ' panel-wide' : ''}`}>
      <div className="panel-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function PrintButton() {
  return (
    <button type="button" className="button-secondary no-print" onClick={() => window.print()}>
      Print or save as PDF
    </button>
  );
}
