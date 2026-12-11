import type { ModuleKey, Permission } from '@dss/shared';
import type { ReactNode } from 'react';
import type { IconName } from '../components/Icon.tsx';

export interface ModuleLink {
  to: string;
  label: string;
  icon: IconName;
  /** Shown when the person holds any one of these. No permission: everyone in the module. */
  permission?: Permission | Permission[];
  /** Highlight only on this exact address, not on the pages below it. */
  end?: boolean;
}

/**
 * One business module of the Control Tower, as the web app sees it (PLT-02). The left
 * navigation and the router are built from the list in registry.ts; the server decides
 * which modules are switched on, and their names, through Administration, Modules.
 */
export interface WebModule {
  key: ModuleKey;
  /** The module's own pages, listed under its name in the left navigation. */
  nav: ModuleLink[];
  /** The module's pages under Administration. */
  admin: ModuleLink[];
  /** The module's <Route> elements. They answer "not found" while the module is switched off. */
  routes: ReactNode;
  /** What the top bar search finds in this module: the page it opens with ?search=. */
  search?: { path: string; placeholder: string; permission: Permission };
}
