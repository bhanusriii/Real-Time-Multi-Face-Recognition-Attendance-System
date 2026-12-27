/**
 * REAL-TIME MULTI-FACE RECOGNITION-BASED ATTENDANCE SYSTEM
 * Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, Andhra Pradesh, India
 */

import { useState, useEffect } from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { Header } from './components/Header.tsx';
import { Sidebar, NavItem } from './components/Sidebar.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { LiveAttendancePage } from './pages/LiveAttendancePage.tsx';
import { RegisterStudentPage } from './pages/RegisterStudentPage.tsx';
import { BulkRegisterPage } from './pages/BulkRegisterPage.tsx';
import { AttendanceRecordsPage } from './pages/AttendanceRecordsPage.tsx';
import { StudentsPage } from './pages/StudentsPage.tsx';
import { UserManagementPage } from './pages/UserManagementPage.tsx';
import { ModelEvaluationPage } from './pages/ModelEvaluationPage.tsx';
import { LocationSettingsPage } from './pages/LocationSettingsPage.tsx';
import { useCampusLocation } from './hooks/useCampusLocation.ts';

const ADMIN_ONLY_TABS: Set<NavItem> = new Set([
  'register-student',
  'batch-register',
  'manage-users',
  'location-settings',
]);

function ProtectedWorkspace() {
  const { user, isLoading: authLoading, isAuthenticated, isAdmin, logout } = useAuth();
  const [currentTab, setCurrentTab] = useState<NavItem>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  // Reset active navigation tab to role dashboard whenever logged-in user changes
  useEffect(() => {
    setCurrentTab('dashboard');
    setMobileMenuOpen(false);
  }, [user?.user_id, user?.role]);

  const {
    coords,
    accuracy,
    verification,
    isLoading: locationLoading,
    gpsError,
    refreshLocation,
    reverifyWithCurrentCoords,
  } = useCampusLocation(isAuthenticated);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="w-8 h-8 animate-spin text-teal-600" />
        <p className="text-sm font-medium">Verifying authorized session...</p>
      </div>
    );
  }

  // Redirect unauthenticated users to the Login Page
  if (!isAuthenticated || !user) {
    return <LoginPage />;
  }

  const isForbiddenTab = ADMIN_ONLY_TABS.has(currentTab) && !isAdmin;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans antialiased">
      <Header
        user={user}
        onLogout={logout}
        locationVerification={verification}
        locationLoading={locationLoading}
        gpsError={gpsError}
        refreshLocation={refreshLocation}
        mobileMenuOpen={mobileMenuOpen}
        setMobileMenuOpen={setMobileMenuOpen}
        onNavigateToLocationSettings={() => {
          if (isAdmin) setCurrentTab('location-settings');
        }}
      />

      <div className="flex-1 flex max-w-7xl w-full mx-auto">
        <Sidebar
          user={user}
          currentTab={currentTab}
          setCurrentTab={setCurrentTab}
          mobileMenuOpen={mobileMenuOpen}
          setMobileMenuOpen={setMobileMenuOpen}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-y-auto">
          {isForbiddenTab ? (
            <div className="p-6 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 space-y-3 max-w-xl">
              <div className="flex items-center gap-2 font-semibold text-base">
                <ShieldAlert className="w-5 h-5 text-rose-600" />
                <span>Access Restricted (403 Forbidden)</span>
              </div>
              <p className="text-xs text-rose-800 leading-relaxed">
                This section requires Administrator privileges. Faculty accounts can access the
                dashboard, mark multi-face attendance, view student directories, and export
                attendance reports.
              </p>
              <button
                type="button"
                onClick={() => setCurrentTab('dashboard')}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold cursor-pointer"
              >
                Return to Faculty Dashboard
              </button>
            </div>
          ) : (
            <>
              {currentTab === 'dashboard' && (
                <DashboardPage
                  user={user}
                  onStartAttendance={() => setCurrentTab('live-attendance')}
                  onNavigateToBatchRegister={() => setCurrentTab('batch-register')}
                  onNavigateToRecords={() => setCurrentTab('attendance-records')}
                  onNavigateToStudents={() => setCurrentTab('students')}
                  onNavigateToRegisterStudent={() => setCurrentTab('register-student')}
                  onNavigateToManageUsers={() => setCurrentTab('manage-users')}
                  onNavigateToEvaluation={() => setCurrentTab('model-evaluation')}
                  onNavigateToLocationSettings={() => setCurrentTab('location-settings')}
                />
              )}

              {currentTab === 'live-attendance' && (
                <LiveAttendancePage
                  isAdmin={isAdmin}
                  locationVerification={verification}
                  coords={coords}
                  accuracy={accuracy}
                  onNavigateToSettings={() => setCurrentTab('location-settings')}
                />
              )}

              {currentTab === 'register-student' && isAdmin && (
                <RegisterStudentPage onSuccess={() => setCurrentTab('students')} />
              )}

              {currentTab === 'batch-register' && isAdmin && (
                <BulkRegisterPage onSuccess={() => setCurrentTab('students')} />
              )}

              {currentTab === 'manage-users' && isAdmin && <UserManagementPage />}

              {currentTab === 'attendance-records' && <AttendanceRecordsPage />}

              {currentTab === 'students' && (
                <StudentsPage
                  isAdmin={isAdmin}
                  onNavigateToRegister={() => setCurrentTab('register-student')}
                />
              )}

              {currentTab === 'model-evaluation' && <ModelEvaluationPage isAdmin={isAdmin} />}

              {currentTab === 'location-settings' && isAdmin && (
                <LocationSettingsPage
                  locationVerification={verification}
                  coords={coords}
                  accuracy={accuracy}
                  refreshLocation={refreshLocation}
                  reverifyWithCurrentCoords={reverifyWithCurrentCoords}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ProtectedWorkspace />
    </AuthProvider>
  );
}
