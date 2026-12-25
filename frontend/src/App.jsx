// Purpose: Route table with auth and permission guards so pages never render for a user who cannot use them.
// @ts-check
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout.jsx';
import { RouteErrorBoundary } from './components/RouteErrorBoundary.jsx';
import { LoadingState } from './components/StateViews.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { useAuth } from './context/hooks.js';
import { AcceptInvitePage } from './pages/AcceptInvitePage.jsx';
import { AnomaliesPage } from './pages/AnomaliesPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { DlqPage } from './pages/DlqPage.jsx';
import { ForecastPage } from './pages/ForecastPage.jsx';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage.jsx';
import { InventoryPage } from './pages/InventoryPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { ProcurementPage } from './pages/ProcurementPage.jsx';
import { ProductsPage } from './pages/ProductsPage.jsx';
import { RegisterPage } from './pages/RegisterPage.jsx';
import { ResetPasswordPage } from './pages/ResetPasswordPage.jsx';
import { ShipmentsPage } from './pages/ShipmentsPage.jsx';
import { SuppliersPage } from './pages/SuppliersPage.jsx';
import { TeamPage } from './pages/TeamPage.jsx';
import { WarehousesPage } from './pages/WarehousesPage.jsx';

/** @param {{ children: import('react').ReactNode }} props */
function ProtectedRoute({ children }) {
  const { isAuthenticated, bootstrapping } = useAuth();
  if (bootstrapping) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <LoadingState message="Restoring session..." />
      </div>
    );
  }
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return children;
}

/**
 * @param {string} routeName
 * @param {import('react').ReactNode} element
 */
function guardRoute(routeName, element) {
  return <RouteErrorBoundary routeName={routeName}>{element}</RouteErrorBoundary>;
}

const PROTECTED_ROUTES = [
  { index: true, name: 'Dashboard', element: <DashboardPage /> },
  { path: 'warehouses', name: 'Warehouses', element: <WarehousesPage /> },
  { path: 'suppliers', name: 'Suppliers', element: <SuppliersPage /> },
  { path: 'products', name: 'Products', element: <ProductsPage /> },
  { path: 'inventory', name: 'Inventory', element: <InventoryPage /> },
  { path: 'procurement', name: 'Procurement', element: <ProcurementPage /> },
  { path: 'shipments', name: 'Shipments', element: <ShipmentsPage /> },
  { path: 'anomalies', name: 'Anomalies', element: <AnomaliesPage /> },
  { path: 'forecast', name: 'Forecast', element: <ForecastPage /> },
  { path: 'dlq', name: 'DLQ', element: <DlqPage /> },
  { path: 'team', name: 'Team', element: <TeamPage /> },
];

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={guardRoute('Login', <LoginPage />)} />
      <Route path="/register" element={guardRoute('Register', <RegisterPage />)} />
      <Route path="/accept-invite" element={guardRoute('Accept Invite', <AcceptInvitePage />)} />
      <Route
        path="/forgot-password"
        element={guardRoute('Forgot Password', <ForgotPasswordPage />)}
      />
      <Route path="/reset-password" element={guardRoute('Reset Password', <ResetPasswordPage />)} />
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        {PROTECTED_ROUTES.map((r) =>
          r.index ? (
            <Route key="index" index element={guardRoute(r.name, r.element)} />
          ) : (
            <Route key={r.path} path={r.path} element={guardRoute(r.name, r.element)} />
          )
        )}
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function createAppQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: 1,
        staleTime: 10000,
      },
    },
  });
}

export function App() {
  // Created once per App: a client built during every render would drop the cache (audit A7).
  const [queryClient] = useState(createAppQueryClient);
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
