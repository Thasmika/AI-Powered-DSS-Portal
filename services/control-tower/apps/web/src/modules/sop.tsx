import { MODULE_KEYS, PERMISSIONS } from '@dss/shared';
import { Route } from 'react-router';
import { RequirePermission } from '../auth/guards.tsx';
import { FileCleanupPage } from '../pages/admin/FileCleanupPage.tsx';
import { ClientDashboardPage } from '../pages/dashboards/ClientDashboardPage.tsx';
import { SopOverviewPage } from '../pages/dashboards/SopOverviewPage.tsx';
import { WarehouseDashboardPage } from '../pages/dashboards/WarehouseDashboardPage.tsx';
import { ImportDetailRoute } from '../pages/imports/ImportDetailPage.tsx';
import { ImportsListPage } from '../pages/imports/ImportsListPage.tsx';
import { ObsoleteSopsPage } from '../pages/sops/ObsoleteSopsPage.tsx';
import { SopCreatePage } from '../pages/sops/SopCreatePage.tsx';
import { SopDetailRoute } from '../pages/sops/SopDetailPage.tsx';
import { SopsListPage } from '../pages/sops/SopsListPage.tsx';
import type { WebModule } from './types.ts';

/** SOP Workflow Management, the first module of the Control Tower. */
export const sopModule: WebModule = {
  key: MODULE_KEYS.SOP,
  nav: [
    {
      to: '/dashboard/sop',
      label: 'Dashboard',
      icon: 'dashboard',
      permission: PERMISSIONS.SOPS_VIEW,
    },
    {
      to: '/sops',
      label: 'SOP library',
      icon: 'library',
      permission: PERMISSIONS.SOPS_VIEW,
      end: true,
    },
    {
      to: '/sops/obsolete',
      label: 'Obsolete SOPs',
      icon: 'archive',
      permission: PERMISSIONS.SOPS_VIEW,
    },
  ],
  admin: [
    {
      to: '/admin/imports',
      label: 'SOP import',
      icon: 'upload',
      permission: PERMISSIONS.IMPORTS_MANAGE,
    },
    {
      to: '/admin/file-cleanup',
      label: 'Clean up old files',
      icon: 'cleanup',
      permission: PERMISSIONS.FILES_PURGE,
    },
  ],
  search: {
    path: '/sops',
    placeholder: 'Search SOP ID, title or client',
    permission: PERMISSIONS.SOPS_VIEW,
  },
  routes: (
    <>
      <Route element={<RequirePermission permission={PERMISSIONS.SOPS_VIEW} />}>
        <Route path="sops" element={<SopsListPage />} />
        <Route path="sops/obsolete" element={<ObsoleteSopsPage />} />
        <Route path="sops/:id" element={<SopDetailRoute />} />
        <Route path="dashboard/sop" element={<SopOverviewPage />} />
        <Route path="dashboard/warehouses/:id" element={<WarehouseDashboardPage />} />
        <Route path="dashboard/clients/:id" element={<ClientDashboardPage />} />
      </Route>
      <Route element={<RequirePermission permission={PERMISSIONS.SOPS_MANAGE} />}>
        <Route path="sops/new" element={<SopCreatePage />} />
      </Route>
      <Route element={<RequirePermission permission={PERMISSIONS.IMPORTS_MANAGE} />}>
        <Route path="admin/imports" element={<ImportsListPage />} />
        <Route path="admin/imports/:id" element={<ImportDetailRoute />} />
      </Route>
      <Route element={<RequirePermission permission={PERMISSIONS.FILES_PURGE} />}>
        <Route path="admin/file-cleanup" element={<FileCleanupPage />} />
      </Route>
    </>
  ),
};
