import React, { useState, useEffect } from 'react'
import { activePosMode } from './utils/posTypes.js'
import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext.jsx'
import { MaintenanceProvider } from './context/MaintenanceContext.jsx'
import { useMaintenance } from './context/MaintenanceContext.jsx'
import MaintenanceGate from './components/MaintenanceGate.jsx'
import { StakeholderProvider } from './context/StakeholderContext.jsx'
import LoginPage from './pages/Login.jsx'
import { ThemeProvider, useTheme } from './context/ThemeContext.jsx'
import { POSModeProvider, usePOSMode } from './context/POSModeContext.jsx'
import { LanguageProvider } from './context/LanguageContext.jsx'
import { NetworkProvider, useNetwork, setGlobalTriggerOffline } from './context/NetworkContext.jsx'
import { MobileViewProvider, useMobileView } from './context/MobileViewContext.jsx'
import './styles/global-mobile.css'
import NetworkErrorOverlay from './components/NetworkErrorOverlay.jsx'
import Layout from './components/Layout.jsx'
import POSPage from './pages/POS.jsx'
import PoultryMobilePOS from './pages/PoultryMobilePOS.jsx'
import LinePOS from './pages/LinePOS.jsx'
import LineMobilePOS from './pages/LineMobilePOS.jsx'
import OrdersPage from './pages/Orders.jsx'
import MenuPage from './pages/Menu.jsx'
import EmployeesPage from './pages/Employees.jsx'
import AnalyticsPage from './pages/Analytics.jsx'
import AttendancePage from './pages/Attendance.jsx'
import ProfilePage from './pages/Profile.jsx'
import KitchenPage from './pages/Kitchen.jsx'
import BillingQueue from './pages/BillingQueue.jsx'
import CustomerMenu from './pages/CustomerMenu.jsx'
import AIAssistant from './pages/AIAssistant.jsx'
import InventoryPage from './pages/Inventory.jsx'
import Production from './pages/Production.jsx'
import TailoringJobsPage from './pages/TailoringJobs.jsx'
import ExpendituresPage from './pages/Expenditures.jsx'
import CustomersPage from './pages/Customers.jsx'
import PoultryClients from './pages/PoultryClients.jsx'
import PoultryHistory from './pages/PoultryHistory.jsx'
import ProjectTracker from './pages/ProjectTracker.jsx'
import MasterBackoffice from './pages/MasterBackoffice.jsx'
import WhatsAppDashboard from './pages/WhatsAppDashboard.jsx'
import ProBloomProvisionClient from './pages/ProBloomProvisionClient.jsx'
import WaitlistRegistration from './pages/WaitlistRegistration.jsx'
import WaitlistMonitor from './pages/WaitlistMonitor.jsx'
import LicenseManagement from './pages/LicenseManagement.jsx'
import SalesBackoffice, { SalesNewAccount } from './pages/SalesBackoffice.jsx'
import SalesTeam from './pages/SalesTeam.jsx'
import ConsoleLayout from './console/ConsoleLayout.jsx'
import DashboardPage from './console/DashboardPage.jsx'
import LicencesPage from './console/LicencesPage.jsx'
import FinancePage from './console/FinancePage.jsx'
import ActivityPage from './console/ActivityPage.jsx'
import MaintenanceNoticeBanner from './components/MaintenanceNoticeBanner.jsx'
import MaintenanceBanners from './pages/MaintenanceBanners.jsx'
import MaintenancePage from './pages/MaintenancePage.jsx'
import api from './api/client.js'
import logger from './utils/productionLogger.js'
import { initBluetoothPrinters } from './api/printerUtils.js'
import { BrokerageProvider } from './context/BrokerageContext.jsx'
import BrokersPage from './pages/Brokers.jsx'
import BrokerDashboard from './pages/BrokerDashboard.jsx'

// ─── cous_web: Customer Ordering App (merged) ────────────────────────────────
import { NetworkProvider as CousNetworkProvider, useNetwork as useCousNetwork, setGlobalTriggerOffline as setCousGlobalTriggerOffline } from './cous/context/NetworkContext.jsx'
import { ThemeProvider as CousThemeProvider } from './cous/context/ThemeContext.jsx'
import CousNetworkErrorOverlay from './cous/components/NetworkErrorOverlay.jsx'
import CousWelcome from './cous/pages/Welcome.jsx'
import CousHome from './cous/pages/Home.jsx'
import CousLogin from './cous/pages/Login.jsx'
import CousOtpLogs from './cous/pages/OtpLogs.jsx'
import './cous/index.css'
import './cous/i18n.js'

// ─── Global Error Boundary Safeguard ─────────────────────────────────────────
class GlobalErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    logger.logError('REACT_CRASH', 'Uncaught React Error Boundary Exception', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '40px', textAlign: 'center', background: '#0f172a', color: '#f8fafc', height: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <h2 style={{ fontSize: '24px', fontWeight: 'bold', marginBottom: '16px', color: '#ef4444' }}>⚠️ Application Component Recovered</h2>
          <p style={{ marginBottom: '24px', color: '#94a3b8', maxWidth: '500px' }}>
            An unexpected rendering error occurred. ProBloom automatically protected your POS session from crashing.
          </p>
          <button
            onClick={() => { this.setState({ hasError: false, error: null }); window.location.hash = '#/pos'; }}
            style={{ padding: '12px 24px', background: '#3b82f6', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}
          >
            Return to POS Main View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// ─── Guards ───────────────────────────────────────────────────────────────────

function ProtectedRoute({ children, section }) {
  const { isMaintenance } = useMaintenance()
  const { isAuthenticated, canAccess, user, attendance } = useAuth()
  const { isLine, supermarketMode, isClothing, isPoultry } = usePOSMode()

  // Maintenance has highest priority — let MaintenanceGate handle display
  if (isMaintenance) return null

  if (!isAuthenticated) return <Navigate to="/login" replace />
  if (user?.isProBloomAdmin) return <Navigate to="/probloom-hq" replace />
  if (user?.role === 'sales_person') return <Navigate to="/sales-hq" replace />
  // Stakeholders go to analytics as their home
  if (user?.role === 'stakeholder' && section && !['analytics', 'attendance', 'inventory', 'employees', 'orders', 'menu'].includes(section)) {
    return <Navigate to="/analytics" replace />
  }
  if (section && (section === 'billing' || section === 'kitchen') && (isLine || supermarketMode || isClothing || isPoultry)) {
    return <Navigate to="/orders" replace />
  }
  if (section && user?.role !== 'stakeholder' && !canAccess(section)) {
    if (user?.role === 'waiter' && !attendance?.isActive) {
      return <Navigate to="/profile" replace />
    }
    return <Navigate to="/pos" replace />
  }
  return children
}

// ─── cous_web Helpers ──────────────────────────────────────────────────────────

// Protects the customer menu — redirects to /order if not logged in via cous
function CousProtectedMenu({ element }) {
  const token = localStorage.getItem('km_token');
  const user = JSON.parse(localStorage.getItem('km_user') || '{}');
  if (!token || !user?.phone) {
    // Redirect back to the order/login screen (Welcome page)
    const path = window.location.hash.replace('#', '') || '/';
    return <Navigate to={path.replace('/menu/', '/order/')} replace />;
  }
  return element;
}

// Bridges the cous NetworkContext to its Axios singleton
function CousNetworkBridge() {
  const { triggerOffline, isOffline, errorType, statusCode, retryNow } = useCousNetwork();
  React.useEffect(() => {
    setCousGlobalTriggerOffline(triggerOffline);
  }, [triggerOffline]);
  return <CousNetworkErrorOverlay isOffline={isOffline} errorType={errorType} statusCode={statusCode} retryNow={retryNow} />;
}


// Guard: only the ProBloom Super Admin can access /probloom-hq
function ProBloomAdminRoute({ children }) {
  const { isMaintenance } = useMaintenance()
  const { isAuthenticated, user } = useAuth()

  // Maintenance has highest priority — HQ admin route is also gated
  if (isMaintenance) return null

  if (!isAuthenticated) return <Navigate to="/login" replace />
  if (!user?.isProBloomAdmin) return <Navigate to="/pos" replace />
  return children
}

// Guard: only sales logins can access /sales-hq
function SalesRoute({ children }) {
  const { isMaintenance } = useMaintenance()
  const { isAuthenticated, user } = useAuth()

  if (isMaintenance) return null

  if (!isAuthenticated) return <Navigate to="/login" replace />
  if (user?.role !== 'sales_person') return <Navigate to="/pos" replace />
  return children
}

// ─── Theme Sync ─────────────────────────────────────────────────────────────────
// Syncs the authenticated user's setting with the context
function ThemeSync() {
  const { user } = useAuth() || {};
  const { updateAccentColor, accentColor } = useTheme();

  React.useEffect(() => {
    if (user && user.accentColor && user.accentColor !== accentColor) {
      updateAccentColor(user.accentColor);
    }
  }, [user?.accentColor]);

  return null;
}

function POSModeSync() {
  const { user } = useAuth() || {};
  const { setStoreMode } = usePOSMode();

  React.useEffect(() => {
    if (user && (user.preferredPosMode || user.allPosLayouts)) {
      setStoreMode(activePosMode(user));
    }
  }, [user?.id, user?.preferredPosMode, user?.allPosLayouts, setStoreMode]);

  return null;
}

// ─── Network Global Bridge ───────────────────────────────────────────────────────
// Connects the React NetworkContext to the Axios singleton (non-React)
function NetworkGlobalBridge() {
  const { triggerOffline } = useNetwork();
  React.useEffect(() => {
    setGlobalTriggerOffline(triggerOffline);
  }, [triggerOffline]);
  return null;
}

// ─── POS Dispatcher for Mobile ──────────────────────────────────────────────────
function POSDispatcher() {
  const { isPoultry, isLine } = usePOSMode();
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  if (isPoultry && isMobile) {
    return <PoultryMobilePOS />;
  }
  if (isLine) {
    const linePosView = localStorage.getItem('linePosView') || 'web';
    if (isMobile || linePosView === 'mobile') {
      return <LineMobilePOS />;
    }
    return <LinePOS />;
  }
  return <POSPage />;
}

// ─── License Warning Banner ──────────────────────────────────────────────────────
// Shown across all authenticated pages when the license is expiring soon or missing
function LicenseWarningBanner() {
  const { isAuthenticated, user } = useAuth() || {};
  const navigate = useNavigate();
  const location = useLocation();
  const [licenseWarn, setLicenseWarn] = useState(null);
  const [dismissed, setDismissed] = useState(false);

  // Public pages that don't need the banner
  const isPublicPage = ['/login', '/license'].some(p => location.pathname.startsWith(p)) ||
    location.pathname.startsWith('/menu/') ||
    location.pathname.startsWith('/join-waitlist/') ||
    location.pathname.startsWith('/waitlist-monitor/');

  useEffect(() => {
    if (!isAuthenticated || isPublicPage || user?.isProBloomAdmin || user?.role === 'sales_person') return;
    // Do not run license checks while the system is under maintenance
    if (localStorage.getItem('km_maintenance_active') === 'true') return;
    let cancelled = false;
    api.get('license/status').then(res => {
      if (cancelled) return;
      const s = res.data;
      if (s.valid && s.daysLeft != null && s.daysLeft <= 15) {
        setLicenseWarn({ type: 'warning', message: `Your license expires in ${s.daysLeft} day${s.daysLeft !== 1 ? 's' : ''}. Please renew soon.` });
      } else {
        setLicenseWarn(null);
      }
    }).catch(() => { /* silent fail - backend might be online-only */ });
    return () => { cancelled = true; };
  }, [isAuthenticated, location.pathname]);

  if (!licenseWarn || dismissed || isPublicPage) return null;

  const bannerStyle = {
    position: 'fixed', top: 0, left: 0, right: 0, zIndex: 9999,
    padding: '0.6rem 1.2rem',
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '1rem',
    fontSize: '0.85rem', fontWeight: 600, fontFamily: 'Inter, sans-serif',
    background: licenseWarn.type === 'error'
      ? 'linear-gradient(90deg, #7f1d1d, #991b1b)'
      : 'linear-gradient(90deg, #78350f, #92400e)',
    color: licenseWarn.type === 'error' ? '#fca5a5' : '#fcd34d',
    borderBottom: `1px solid ${licenseWarn.type === 'error' ? '#ef444440' : '#f59e0b40'}`,
    boxShadow: '0 2px 12px rgba(0,0,0,0.3)',
  };

  return (
    <div style={bannerStyle} id="license-warning-banner">
      <span>{licenseWarn.type === 'error' ? '🔒' : '⚠️'} {licenseWarn.message}</span>
      <button
        id="btn-goto-license"
        onClick={() => navigate('/license')}
        style={{
          padding: '0.3rem 0.8rem', borderRadius: '6px', border: 'none', cursor: 'pointer',
          background: 'rgba(255,255,255,0.15)', color: 'white', fontSize: '0.8rem', fontWeight: 700,
        }}
      >Manage License</button>
      <button
        id="btn-dismiss-license-warn"
        onClick={() => setDismissed(true)}
        style={{
          background: 'transparent', border: 'none', cursor: 'pointer',
          color: 'rgba(255,255,255,0.5)', fontSize: '1rem', lineHeight: 1,
        }}
      >✕</button>
    </div>
  );
}

export default function App() {
  useEffect(() => {
    initBluetoothPrinters();
    logger.logEvent('STARTUP', 'ProBloom POS Web Application Initialized');

    const handleGlobalError = (event) => {
      logger.logError('WINDOW_ERROR', event.message || 'Global Window Exception', event.error, {
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno
      });
    };

    const handleUnhandledRejection = (event) => {
      logger.logError('UNHANDLED_PROMISE', 'Unhandled Promise Rejection', event.reason);
    };

    const syncPoultryQueue = async () => {
      try {
        const rawLocal = localStorage.getItem('poultry_history_bills');
        if (!rawLocal) return;
        const localBills = JSON.parse(rawLocal);
        const unsynced = localBills.filter(b => !b._synced);
        if (unsynced.length === 0) return;

        for (const b of unsynced) {
          try {
            const payload = {
              tableNumber: null,
              source: 'poultry',
              orderType: 'takeaway',
              billNumber: b.billNumber || b.id,
              orderNumber: b.billNumber || b.id,
              status: b.status === 'PENDING' ? 'PENDING' : 'PAID',
              paymentStatus: b.paymentStatus || 'paid',
              paymentMethod: b.paymentMethod || 'CASH',
              customerName: b.customerName || b.clientName || 'Walk-in',
              subtotal: b.subtotal || b.total || 0,
              total: b.total || 0,
              notes: b.notes || `||BILLNO:${b.billNumber || b.id}||`,
              items: (b.items || []).map(i => ({
                menuItemId: i.menuItemId || i.id,
                name: i.name || i.itemName || 'Poultry Item',
                price: i.price || i.rate || 0,
                quantity: i.quantity || i.qty || 1,
                notes: `Weight: ${i.quantity || i.qty || 1} @ ${i.price || i.rate || 0}`
              }))
            };
            await api.post('/orders', payload);
            b._synced = true;
          } catch (err) {
            console.warn('Failed syncing poultry bill to backend:', err);
          }
        }
        localStorage.setItem('poultry_history_bills', JSON.stringify(localBills));
        window.dispatchEvent(new CustomEvent('offline-sync-completed'));
      } catch (e) {
        console.warn('Poultry sync error:', e);
      }
    };

    window.syncPoultryQueue = syncPoultryQueue;
    window.addEventListener('online', syncPoultryQueue);
    syncPoultryQueue();

    return () => {
      window.removeEventListener('error', handleGlobalError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
      window.removeEventListener('online', syncPoultryQueue);
    };
  }, []);

  return (
    <GlobalErrorBoundary>
      <NetworkProvider>
        <BrokerageProvider>
          <ThemeProvider>
            <MobileViewProvider>
              <LanguageProvider>
                <POSModeProvider>
                  <AuthProvider>
                    <MaintenanceProvider>
                      <StakeholderProvider>
                        <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                          <ThemeSync />
                          <POSModeSync />
                          <MaintenanceNoticeBanner />
                          <LicenseWarningBanner />
                          {/* MaintenanceGate wraps ALL routes — maintenance has highest priority */}
                          <MaintenanceGate>
                            <Routes>
                              <Route path="/login" element={<LoginPage />} />
                              <Route path="/maintenance" element={<MaintenancePage />} />
                              <Route path="/license" element={<LicenseManagement />} />
                              <Route path="/join-waitlist/:restaurantId" element={<WaitlistRegistration />} />
                              <Route path="/waitlist-monitor/:restaurantId" element={<WaitlistMonitor />} />
                              <Route path="/waitlist-monitor/:restaurantId/" element={<WaitlistMonitor />} />

                              {/* ── cous_web: Customer Ordering App (replaces old CustomerMenu) ── */}
                              <Route path="/order/:restaurantId/:tableNumber" element={
                                <CousNetworkProvider>
                                  <CousThemeProvider>
                                    <CousNetworkBridge />
                                    <CousWelcome />
                                  </CousThemeProvider>
                                </CousNetworkProvider>
                              } />
                              <Route path="/menu/:restaurantId/:tableNumber" element={
                                <CousNetworkProvider>
                                  <CousThemeProvider>
                                    <CousNetworkBridge />
                                    <CousProtectedMenu element={<CousHome />} />
                                  </CousThemeProvider>
                                </CousNetworkProvider>
                              } />
                              <Route path="/otp-logs" element={
                                <CousNetworkProvider>
                                  <CousThemeProvider>
                                    <CousOtpLogs />
                                  </CousThemeProvider>
                                </CousNetworkProvider>
                              } />

                              {/* ── ProBloom HQ — Secret Master Admin Dashboard ── */}
                              <Route path="/probloom-hq" element={<ProBloomAdminRoute><ConsoleLayout scope="hq" /></ProBloomAdminRoute>}>
                                <Route index element={<DashboardPage scope="hq" />} />
                                <Route path="accounts" element={<MasterBackoffice />} />
                                <Route path="provision" element={<ProBloomProvisionClient />} />
                                <Route path="licences" element={<LicencesPage scope="hq" />} />
                                <Route path="sales" element={<SalesTeam />} />
                                <Route path="finance" element={<FinancePage scope="hq" />} />
                                <Route path="activity" element={<ActivityPage scope="hq" />} />
                                <Route path="maintenance" element={<MaintenanceBanners />} />
                              </Route>
                              <Route path="/sales-hq" element={<SalesRoute><ConsoleLayout scope="sales" /></SalesRoute>}>
                                <Route index element={<DashboardPage scope="sales" />} />
                                <Route path="accounts" element={<SalesBackoffice />} />
                                <Route path="new" element={<SalesNewAccount />} />
                                <Route path="licences" element={<LicencesPage scope="sales" />} />
                                <Route path="finance" element={<FinancePage scope="sales" />} />
                                <Route path="activity" element={<ActivityPage scope="sales" />} />
                              </Route>

                              {/* ── ProBloom App (for restaurant clients) ── */}
                              <Route path="/" element={<ProtectedRoute><Layout /></ProtectedRoute>}>
                                <Route index element={<Navigate to="/pos" replace />} />
                                <Route path="pos" element={<ProtectedRoute section="pos"><POSDispatcher /></ProtectedRoute>} />
                                <Route path="orders" element={<ProtectedRoute section="orders"><OrdersPage /></ProtectedRoute>} />
                                <Route path="menu" element={<ProtectedRoute section="menu"><MenuPage /></ProtectedRoute>} />
                                <Route path="employees" element={<ProtectedRoute section="employees"><EmployeesPage /></ProtectedRoute>} />
                                <Route path="kitchen" element={<ProtectedRoute section="kitchen"><KitchenPage /></ProtectedRoute>} />
                                <Route path="billing-queue" element={<ProtectedRoute section="billing"><BillingQueue /></ProtectedRoute>} />
                                <Route path="analytics" element={<ProtectedRoute section="analytics"><AnalyticsPage /></ProtectedRoute>} />
                                <Route path="attendance" element={<ProtectedRoute section="attendance"><AttendancePage /></ProtectedRoute>} />
                                <Route path="ai-assistant" element={<ProtectedRoute><AIAssistant /></ProtectedRoute>} />
                                <Route path="inventory" element={<ProtectedRoute section="inventory"><InventoryPage /></ProtectedRoute>} />
                                <Route path="production" element={<ProtectedRoute section="inventory"><Production /></ProtectedRoute>} />
                                <Route path="clothing-stock" element={<Navigate to="/inventory" replace />} />
                                <Route path="tailoring-jobs" element={<ProtectedRoute section="tailoring"><TailoringJobsPage /></ProtectedRoute>} />
                                <Route path="expenditures" element={<ProtectedRoute section="expenditures"><ExpendituresPage /></ProtectedRoute>} />
                                <Route path="customers" element={<ProtectedRoute><CustomersPage /></ProtectedRoute>} />
                                <Route path="brokers" element={<ProtectedRoute><BrokersPage /></ProtectedRoute>} />
                                <Route path="broker-dashboard" element={<ProtectedRoute><BrokerDashboard /></ProtectedRoute>} />
                                <Route path="poultry-clients" element={<ProtectedRoute section="pos"><PoultryClients /></ProtectedRoute>} />
                                <Route path="poultry-history" element={<ProtectedRoute section="pos"><PoultryHistory /></ProtectedRoute>} />
                                <Route path="kanban" element={<ProtectedRoute><ProjectTracker /></ProtectedRoute>} />
                                <Route path="whatsapp" element={<ProtectedRoute><WhatsAppDashboard /></ProtectedRoute>} />
                                <Route path="profile" element={<ProtectedRoute><ProfilePage /></ProtectedRoute>} />
                              </Route>

                              <Route path="*" element={<Navigate to="/pos" replace />} />
                            </Routes>
                          </MaintenanceGate>
                        </HashRouter>
                      </StakeholderProvider>
                    </MaintenanceProvider>
                  </AuthProvider>
                </POSModeProvider>
              </LanguageProvider>
            </MobileViewProvider>
          </ThemeProvider>
        </BrokerageProvider>
        {/* Network Error Overlay — above all routes, outside Router */}
        <NetworkGlobalBridge />
        <NetworkErrorOverlay />
      </NetworkProvider>
    </GlobalErrorBoundary>
  )
}
