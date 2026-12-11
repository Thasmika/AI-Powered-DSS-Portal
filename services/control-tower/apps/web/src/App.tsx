import { PERMISSIONS } from '@dss/shared';
import { BrowserRouter, Route, Routes } from 'react-router';
import { BASE_PATH } from './api/base.ts';
import { AuthProvider } from './auth/AuthProvider.tsx';
import { RequireAuth, RequireModule, RequirePermission } from './auth/guards.tsx';
import { AppShell } from './layout/AppShell.tsx';
import { WEB_MODULES } from './modules/registry.ts';
import { AccountPage } from './pages/AccountPage.tsx';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { NotificationsPage } from './pages/NotificationsPage.tsx';
import { SetPasswordPage } from './pages/SetPasswordPage.tsx';
import { NotificationTemplatesPage } from './pages/admin/NotificationTemplatesPage.tsx';
import { ModulesPage } from './pages/admin/ModulesPage.tsx';
import { UserCreatePage } from './pages/admin/UserCreatePage.tsx';
import { UserDetailRoute } from './pages/admin/UserDetailPage.tsx';
import { UsersListPage } from './pages/admin/UsersListPage.tsx';
import { WorkflowsPage } from './pages/admin/WorkflowsPage.tsx';
import { ClientCreatePage } from './pages/reference/ClientCreatePage.tsx';
import { ClientDetailRoute } from './pages/reference/ClientDetailPage.tsx';
import { ClientsListPage } from './pages/reference/ClientsListPage.tsx';
import { HolidaysPage } from './pages/reference/HolidaysPage.tsx';
import { SettingsPage } from './pages/reference/SettingsPage.tsx';
import { ReportPage } from './pages/reports/ReportPage.tsx';
import { ReportsListPage } from './pages/reports/ReportsListPage.tsx';
import { TeamsPage } from './pages/reference/TeamsPage.tsx';
import { WarehousesPage } from './pages/reference/WarehousesPage.tsx';
import { ForbiddenPage, NotFoundPage } from './pages/SimplePages.tsx';
import { SystemStatusPage } from './pages/SystemStatusPage.tsx';
import { MyTasksPage, TeamQueuePage } from './pages/tasks/TasksPages.tsx';

/** Every page of the web app (Step 2 guide 12.1). Each module brings its own pages (modules/). */
export default function App() {
  return (
    <BrowserRouter basename={BASE_PATH.replace(/\/$/, '') || '/'}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/set-password" element={<SetPasswordPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />

          <Route element={<RequireAuth />}>
            <Route element={<AppShell />}>
              <Route index element={<HomePage />} />
              <Route path="account" element={<AccountPage />} />
              <Route path="tasks" element={<MyTasksPage />} />
              <Route path="tasks/team" element={<TeamQueuePage />} />
              <Route path="notifications" element={<NotificationsPage />} />
              <Route path="reports" element={<ReportsListPage />} />
              <Route path="reports/:key" element={<ReportPage />} />
              <Route element={<RequirePermission permission={PERMISSIONS.NOTIFICATIONS_MANAGE} />}>
                <Route path="admin/notice-templates" element={<NotificationTemplatesPage />} />
              </Route>
              {WEB_MODULES.map((m) => (
                <Route key={m.key} element={<RequireModule moduleKey={m.key} />}>
                  {m.routes}
                </Route>
              ))}
              <Route element={<RequirePermission permission={PERMISSIONS.USERS_VIEW} />}>
                <Route path="admin/users" element={<UsersListPage />} />
                <Route path="admin/users/:id" element={<UserDetailRoute />} />
              </Route>
              <Route element={<RequirePermission permission={PERMISSIONS.USERS_MANAGE} />}>
                <Route path="admin/users/new" element={<UserCreatePage />} />
              </Route>

              <Route element={<RequirePermission permission={PERMISSIONS.WORKFLOWS_MANAGE} />}>
                <Route path="admin/workflows" element={<WorkflowsPage />} />
              </Route>
              <Route element={<RequirePermission permission={PERMISSIONS.MODULES_MANAGE} />}>
                <Route path="admin/modules" element={<ModulesPage />} />
              </Route>
              <Route element={<RequirePermission permission={PERMISSIONS.SYSTEM_STATUS} />}>
                <Route path="admin/system" element={<SystemStatusPage />} />
              </Route>
              <Route element={<RequirePermission permission={PERMISSIONS.CLIENTS_VIEW} />}>
                <Route path="clients" element={<ClientsListPage />} />
                <Route path="clients/:id" element={<ClientDetailRoute />} />
              </Route>
              <Route element={<RequirePermission permission={PERMISSIONS.CLIENTS_MANAGE} />}>
                <Route path="clients/new" element={<ClientCreatePage />} />
              </Route>
              <Route element={<RequirePermission permission={PERMISSIONS.WAREHOUSES_VIEW} />}>
                <Route path="warehouses" element={<WarehousesPage />} />
              </Route>
              <Route path="holidays" element={<HolidaysPage />} />
              <Route element={<RequirePermission permission={PERMISSIONS.REFERENCE_MANAGE} />}>
                <Route path="admin/teams" element={<TeamsPage />} />
              </Route>
              <Route
                element={
                  <RequirePermission
                    permission={[PERMISSIONS.SETTINGS_MANAGE, PERMISSIONS.SLA_SETTINGS_MANAGE]}
                  />
                }
              >
                <Route path="admin/settings" element={<SettingsPage />} />
              </Route>
              <Route path="forbidden" element={<ForbiddenPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
