import type { ReactNode } from 'react';
import { Link } from 'react-router';

export function Breadcrumb({
  to,
  label,
  children,
}: {
  to: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <nav aria-label="Breadcrumb" className="breadcrumb">
      <Link to={to}>{label}</Link>
      <span aria-hidden="true"> / </span>
      <span aria-current="page">{children}</span>
    </nav>
  );
}
