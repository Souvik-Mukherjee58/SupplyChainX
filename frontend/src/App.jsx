import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/hooks.js';
import { AuthProvider } from './context/AuthContext.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { Layout } from './components/Layout.jsx';
import { LoadingState } from './components/StateViews.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { RegisterPage } from './pages/RegisterPage.jsx';
import { AcceptInvitePage } from './pages/AcceptInvitePage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { WarehousesPage } from './pages/WarehousesPage.jsx';
import { SuppliersPage } from './pages/SuppliersPage.jsx';
import { ProductsPage } from './pages/ProductsPage.jsx';
import { InventoryPage } from './pages/InventoryPage.jsx';
import { ProcurementPage } from './pages/ProcurementPage.jsx';
import { ShipmentsPage } from './pages/ShipmentsPage.jsx';
import { AnomaliesPage } from './pages/AnomaliesPage.jsx';
import { ForecastPage } from './pages/ForecastPage.jsx';
import { DlqPage } from './pages/DlqPage.jsx';
import { TeamPage } from './pages/TeamPage.jsx';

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
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/accept-invite" element={<AcceptInvitePage />} />
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="warehouses" element={<WarehousesPage />} />
        <Route path="suppliers" element={<SuppliersPage />} />
        <Route path="products" element={<ProductsPage />} />
        <Route path="inventory" element={<InventoryPage />} />
        <Route path="procurement" element={<ProcurementPage />} />
        <Route path="shipments" element={<ShipmentsPage />} />
        <Route path="anomalies" element={<AnomaliesPage />} />
        <Route path="forecast" element={<ForecastPage />} />
        <Route path="dlq" element={<DlqPage />} />
        <Route path="team" element={<TeamPage />} />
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
