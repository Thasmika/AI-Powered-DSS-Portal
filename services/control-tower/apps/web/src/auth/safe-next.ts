/**
 * Where to go after signing in. Only addresses inside this app are allowed,
 * so a link like /login?next=https://evil.example cannot send people elsewhere.
 */
export function safeNext(value: string | null | undefined): string {
  if (!value || !value.startsWith('/')) return '/';
  if (value.startsWith('//') || value.startsWith('/\\')) return '/';
  if (value === '/login' || value.startsWith('/login?')) return '/';
  return value;
}

export function loginAddress(currentPath: string): string {
  const next = safeNext(currentPath);
  return next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`;
}
