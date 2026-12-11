import type { ReactNode } from 'react';
import lockup from '../assets/3pl-efl-lockup.png';

/** Centred card for sign-in, set password and forgot password. */
export function PublicLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="public-page">
      <main className="public-card">
        <img className="brand-lockup" src={lockup} alt="3PL efl" />
        <div className="brand-mark">DSS Operations Control Tower</div>
        <h1>{title}</h1>
        {children}
      </main>
    </div>
  );
}
