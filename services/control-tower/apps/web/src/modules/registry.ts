import type { CurrentUser } from '@dss/shared';
import { sopModule } from './sop.tsx';
import type { ModuleLink, WebModule } from './types.ts';

/**
 * Every module the web app has pages for. A new module adds its file here and a row in the
 * modules table; the left navigation and the router pick it up without other changes.
 */
export const WEB_MODULES: readonly WebModule[] = [sopModule];

/** The person's modules that are switched on and built here, in the server's order and names. */
export function enabledModules(user: CurrentUser): (WebModule & { name: string })[] {
  return user.modules.flatMap((m) => {
    const found = WEB_MODULES.find((w) => w.key === m.key);
    return found ? [{ ...found, name: m.name }] : [];
  });
}

export function canSee(link: ModuleLink, permissions: readonly string[]): boolean {
  if (!link.permission) return true;
  return [link.permission].flat().some((p) => permissions.includes(p));
}
