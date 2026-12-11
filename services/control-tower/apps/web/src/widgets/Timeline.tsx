import type { ReactNode } from 'react';

export interface TimelineItem {
  key: string;
  when: string;
  title: ReactNode;
  detail?: ReactNode;
}

/** Events newest first, each with its time (client history, stage history). */
export function Timeline({ items, emptyText }: { items: TimelineItem[]; emptyText: string }) {
  if (items.length === 0) return <p className="field-hint">{emptyText}</p>;
  return (
    <ol className="timeline">
      {items.map((item) => (
        <li key={item.key}>
          <span className="timeline-when">{item.when}</span>
          <span className="timeline-title">{item.title}</span>
          {item.detail && <span className="timeline-detail">{item.detail}</span>}
        </li>
      ))}
    </ol>
  );
}
