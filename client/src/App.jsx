import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from './context/AuthContext.jsx';
import AppLayout from './layouts/AppLayout.jsx';
import { Login, Register, ForgotPassword } from './pages/Auth.jsx';

// Every page is code-split; charts are split again inside the pages that use them.
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Voice = lazy(() => import('./pages/Voice.jsx'));
const Sales = lazy(() => import('./pages/Sales.jsx'));
const Expenses = lazy(() => import('./pages/Expenses.jsx'));
const Udhaar = lazy(() => import('./pages/Udhaar.jsx'));
const Customers = lazy(() => import('./pages/Customers.jsx'));
const CustomerDetail = lazy(() => import('./pages/CustomerDetail.jsx'));
const Inventory = lazy(() => import('./pages/Inventory.jsx'));
const Reports = lazy(() => import('./pages/Reports.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const Onboarding = lazy(() => import('./pages/Onboarding.jsx'));
const More = lazy(() => import('./pages/More.jsx'));
const Team = lazy(() => import('./pages/Team.jsx'));
const Safety = lazy(() => import('./pages/Safety.jsx'));
const Advisor = lazy(() => import('./pages/Advisor.jsx'));
const Notifications = lazy(() => import('./pages/Notifications.jsx'));
const Integrations = lazy(() => import('./pages/Integrations.jsx'));

const Spinner = () => <div className="min-h-[40vh] flex items-center justify-center" role="status" aria-label="Loading"><Loader2 className="animate-spin text-brand-600" size={32} /></div>;

function Protected({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  return children;
}
function PublicOnly({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <Spinner />;
  return user ? <Navigate to="/" replace /> : children;
}

export default function App() {
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
        <Route path="/register" element={<PublicOnly><Register /></PublicOnly>} />
        <Route path="/forgot-password" element={<PublicOnly><ForgotPassword /></PublicOnly>} />
        <Route path="/onboarding" element={<Protected><Onboarding /></Protected>} />
        <Route element={<Protected><AppLayout /></Protected>}>
          <Route index element={<Dashboard />} />
          <Route path="voice" element={<Voice />} />
          <Route path="sales" element={<Sales />} />
          <Route path="expenses" element={<Expenses />} />
          <Route path="udhaar" element={<Udhaar />} />
          <Route path="customers" element={<Customers />} />
          <Route path="customers/:id" element={<CustomerDetail />} />
          <Route path="inventory" element={<Inventory />} />
          <Route path="reports" element={<Reports />} />
          <Route path="settings" element={<Settings />} />
          <Route path="more" element={<More />} />
          <Route path="team" element={<Team />} />
          <Route path="safety" element={<Safety />} />
          <Route path="advisor" element={<Advisor />} />
          <Route path="alerts" element={<Notifications />} />
          <Route path="integrations" element={<Integrations />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
