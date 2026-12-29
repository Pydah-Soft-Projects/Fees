
import { useState, useEffect, Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Landing from './pages/Landing';
import Login from './pages/Login';
import DemoCredentials from './pages/DemoCredentials';
import About from './pages/About';
import Dashboard from './pages/Dashboard';
import FeeConfiguration from './pages/FeeConfiguration';
import Students from './pages/Students';
import FeeCollection from './pages/FeeCollection';
import UserManagement from './pages/UserManagement';
import TransportConfiguration from './pages/TransportConfiguration';
import HostelConfiguration from './pages/HostelConfiguration';
import CautionDeposit from './pages/CautionDeposit';
import PaymentConfiguration from './pages/PaymentConfiguration';
import ReminderConfiguration from './pages/ReminderConfiguration';
import AcademicCalendar from './pages/AcademicCalendar';
import BulkFeeUpload from './pages/BulkFeeUpload';
import ConcessionManagement from './pages/ConcessionManagement';
import OverallConcession from './pages/OverallConcession';
import Permissions from './pages/Permissions';
import Settings from './pages/Settings';
import UserProfile from './pages/UserProfile';
const Proceedings = lazy(() => import('./pages/Proceedings'));
const ProceedingsAnalytics = lazy(() => import('./pages/ProceedingsAnalytics'));
import Reports from './pages/Reports';
import DueReports from './pages/DueReports';
import StudentFeeStatement from './pages/StudentFeeStatement';
import VerifyReceipt from './pages/VerifyReceipt';
import TransactionDateModification from './pages/TransactionDateModification';
import useSessionGuard from './lib/useSessionGuard';
import SessionDisplacedModal from './components/SessionDisplacedModal';
import PortalSwitcher from './components/PortalSwitcher';
import { isAuthenticated, getStoredUser, APP_ROUTES } from './lib/auth';

const PageLoader = () => (
  <div className="flex h-screen items-center justify-center bg-gray-50">
    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[var(--primary)]" />
  </div>
);

const ProtectedRoute = ({ children }) => {
  const location = useLocation();
  
  if (!isAuthenticated()) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  
  const user = getStoredUser();
  const role = user?.role;
  const rawPermissions = Array.isArray(user?.permissions) ? user.permissions : [];
  
  // Super admin and Admin bypass permission checks
  if (role === 'superadmin' || role === 'admin') {
    return children;
  }
  
  // User Profile and Dashboard overview are always accessible to authenticated staff
  if (location.pathname === '/user-profile' || location.pathname === '/dashboard') {
    return children;
  }

  // Normalize permissions (stripping capabilities like ':full' and ensuring leading '/')
  const permissions = rawPermissions.map(p => {
    if (typeof p !== 'string') return '';
    const base = p.split(':')[0].trim();
    return base.startsWith('/') ? base : `/${base}`;
  });
  
  // Transaction Dates modification page is allowed only if user has explicit permission
  if (location.pathname === '/transaction-dates') {
    if (
      permissions.includes('/transaction-dates') ||
      rawPermissions.includes('transaction_date_change')
    ) {
      return children;
    }
  }

  // Proceedings: allow page path OR any proceedings_* capability (Create = proceedings_view)
  if (location.pathname === '/proceedings' || location.pathname === '/proceedings-analytics') {
    const canAccessProceedings =
      permissions.includes('/proceedings')
      || permissions.includes('/proceedings-analytics')
      || rawPermissions.includes('proceedings_view')
      || rawPermissions.includes('proceedings_edit')
      || rawPermissions.includes('proceedings_verify')
      || rawPermissions.includes('proceedings_approve');
    if (canAccessProceedings) {
      return children;
    }
  }

  // Fee Configuration: allow page path OR any fee_config_* sub-tab capability
  if (location.pathname === '/fee-config') {
    const canAccessFeeConfig =
      permissions.includes('/fee-config')
      || rawPermissions.some(p => typeof p === 'string' && p.startsWith('fee_config_'));
    if (canAccessFeeConfig) {
      return children;
    }
  }

  // Check if user has permission for the current path
  const hasPermission = permissions.includes(location.pathname) || rawPermissions.includes(location.pathname);
  if (!hasPermission) {
    // Safely redirect to first valid route starting with '/', or default to /dashboard
    const validPermRoute = permissions.find(p => p.startsWith('/') && APP_ROUTES.includes(p) && p !== location.pathname);
    const defaultRoute = validPermRoute || '/dashboard';
    return <Navigate to={defaultRoute} replace />;
  }
  
  return children;
};

function App() {
  // Show the security modal if we were displaced from another device login
  const [showDisplaced, setShowDisplaced] = useState(
    () => sessionStorage.getItem('session_displaced') === '1'
  );

  const handleCloseDisplaced = () => {
    sessionStorage.removeItem('session_displaced');
    setShowDisplaced(false);
  };

  // Target Portal: Clear stale session early when incoming SSO token is detected in URL
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const ssoToken = urlParams.get('token');
    if (ssoToken) {
      localStorage.removeItem('accessToken');
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      localStorage.removeItem('isSSO');
      sessionStorage.clear();
    }
  }, []);

  // Establish SSE connection for real-time single-device enforcement
  useSessionGuard();

  return (
    <Router>
      {/* Security modal — shown when this session was displaced by another device */}
      {showDisplaced && <SessionDisplacedModal onClose={handleCloseDisplaced} />}
      {/* Pydah Universal Portal Switcher — displayed only for SSO authenticated users */}
      <PortalSwitcher />
      <Suspense fallback={<PageLoader />}>
        <Routes>
          {/* Public Routes */}
          <Route path="/" element={<Landing />} />
          <Route path="/about" element={<About />} />
          <Route path="/docs" element={<Navigate to="/about" replace />} />
          <Route path="/login" element={<Login />} />
          <Route path="/demo-credentials" element={<DemoCredentials />} />
          <Route path="/public/verify-receipt" element={<VerifyReceipt />} />
          <Route path="/public/verify-receipt/:receiptNumber" element={<VerifyReceipt />} />

          {/* Protected Routes */}
          <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
          <Route path="/fee-config" element={<ProtectedRoute><FeeConfiguration /></ProtectedRoute>} />
          <Route path="/students" element={<ProtectedRoute><Students /></ProtectedRoute>} />
          <Route path="/fee-collection" element={<ProtectedRoute><FeeCollection /></ProtectedRoute>} />
          <Route path="/reports" element={<ProtectedRoute><Reports /></ProtectedRoute>} />
          <Route path="/due-reports" element={<ProtectedRoute><DueReports /></ProtectedRoute>} />
          <Route path="/fee-statement" element={<ProtectedRoute><StudentFeeStatement /></ProtectedRoute>} />
          <Route path="/user-management" element={<ProtectedRoute><UserManagement /></ProtectedRoute>} />
          <Route path="/transport-config" element={<ProtectedRoute><TransportConfiguration /></ProtectedRoute>} />
          <Route path="/hostel-config" element={<ProtectedRoute><HostelConfiguration /></ProtectedRoute>} />
          <Route path="/caution-deposit" element={<ProtectedRoute><CautionDeposit /></ProtectedRoute>} />
          <Route path="/payment-config" element={<ProtectedRoute><PaymentConfiguration /></ProtectedRoute>} />
          <Route path="/reminders" element={<ProtectedRoute><ReminderConfiguration /></ProtectedRoute>} />
          <Route path="/academic-calendar" element={<ProtectedRoute><AcademicCalendar /></ProtectedRoute>} />
          <Route path="/bulk-fee-upload" element={<ProtectedRoute><BulkFeeUpload /></ProtectedRoute>} />
          <Route path="/concessions" element={<ProtectedRoute><ConcessionManagement /></ProtectedRoute>} />
          <Route path="/overall-concessions" element={<ProtectedRoute><OverallConcession /></ProtectedRoute>} />
          <Route path="/permissions" element={<ProtectedRoute><Permissions /></ProtectedRoute>} />
          <Route path="/settings" element={<ProtectedRoute><Settings /></ProtectedRoute>} />
          <Route path="/user-profile" element={<ProtectedRoute><UserProfile /></ProtectedRoute>} />
          <Route path="/proceedings" element={<ProtectedRoute><Proceedings /></ProtectedRoute>} />
          <Route path="/proceedings-analytics" element={<ProtectedRoute><ProceedingsAnalytics /></ProtectedRoute>} />
          <Route path="/transaction-dates" element={<ProtectedRoute><TransactionDateModification /></ProtectedRoute>} />
          {/* Catch-all: Redirect unknown or malformed paths (e.g. /dashboard/dashboard:full) to /dashboard */}
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </Suspense>
    </Router>
  );
}


export default App;
