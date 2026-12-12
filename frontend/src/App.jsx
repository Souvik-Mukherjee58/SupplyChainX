// @ts-check
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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
import { InventoryPage } from './pages/InventoryPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { ProcurementPage } from './pages/ProcurementPage.jsx';
import { ProductsPage } from './pages/ProductsPage.jsx';
import { RegisterPage } from './pages/RegisterPage.jsx';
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

export function AppRoutes() {
  return (
    <Routes>
      <Route
        path="/login"
        element={
          <RouteErrorBoundary routeName="Login">
            <LoginPage />
          </RouteErrorBoundary>
        }
      />
      <Route
        path="/register"
        element={
          <RouteErrorBoundary routeName="Register">
            <RegisterPage />
          </RouteErrorBoundary>
        }
      />
      <Route
        path="/accept-invite"
        element={
          <RouteErrorBoundary routeName="Accept Invite">
            <AcceptInvitePage />
          </RouteErrorBoundary>
        }
      />
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route
          index
          element={
            <RouteErrorBoundary routeName="Dashboard">
              <DashboardPage />
            </RouteErrorBoundary>
          }
        />
        <Route
          path="warehouses"
          element={
            <RouteErrorBoundary routeName="Warehouses">
              <WarehousesPage />
            </RouteErrorBoundary>
          }
        />
        <Route
          path="suppliers"
          element={
            <RouteErrorBoundary routeName="Suppliers">
              <SuppliersPage />
            </RouteErrorBoundary>
          }
        />
        <Route
          path="products"
          element={
            <RouteErrorBoundary routeName="Products">
              <ProductsPage />
            </RouteErrorBoundary>
          }
        />
        <Route
          path="inventory"
          element={
            <RouteErrorBoundary routeName="Inventory">
              <InventoryPage />
            </RouteErrorBoundary>
          }
        />
        <Route
          path="procurement"
          element={
            <RouteErrorBoundary routeName="Procurement">
              <ProcurementPage />
            </RouteErrorBoundary>
          }
        />
        <Route
          path="shipments"
          element={
            <RouteErrorBoundary routeName="Shipments">
              <ShipmentsPage />
            </RouteErrorBoundary>
          }
        />
        <Route
          path="anomalies"
          element={
            <RouteErrorBoundary routeName="Anomalies">
              <AnomaliesPage />
            </RouteErrorBoundary>
          }
        />
        <Route
          path="forecast"
          element={
            <RouteErrorBoundary routeName="Forecast">
              <ForecastPage />
            </RouteErrorBoundary>
          }
        />
        <Route
          path="dlq"
          element={
            <RouteErrorBoundary routeName="DLQ">
              <DlqPage />
            </RouteErrorBoundary>
          }
        />
        <Route
          path="team"
          element={
            <RouteErrorBoundary routeName="Team">
              <TeamPage />
            </RouteErrorBoundary>
          }
        />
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
  const queryClient = createAppQueryClient();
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
