import {
  LayoutDashboard,
  Camera,
  UserPlus,
  Upload,
  ClipboardList,
  Users,
  MapPin,
  BarChart3,
  GraduationCap,
  UserCog,
} from 'lucide-react';
import { AuthUser } from '../services/api.ts';

export type NavItem =
  | 'dashboard'
  | 'live-attendance'
  | 'batch-register'
  | 'attendance-records'
  | 'students'
  | 'register-student'
  | 'manage-users'
  | 'model-evaluation'
  | 'location-settings';

interface SidebarProps {
  user: AuthUser;
  currentTab: NavItem;
  setCurrentTab: (tab: NavItem) => void;
  mobileMenuOpen: boolean;
  setMobileMenuOpen: (open: boolean) => void;
}

export function Sidebar({
  user,
  currentTab,
  setCurrentTab,
  mobileMenuOpen,
  setMobileMenuOpen,
}: SidebarProps) {
  const isAdmin = user.role === 'admin';

  const navItems: {
    id: NavItem;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    adminOnly?: boolean;
  }[] = [
    {
      id: 'dashboard',
      label: isAdmin ? 'Admin Dashboard' : 'Faculty Dashboard',
      icon: LayoutDashboard,
    },
    { id: 'live-attendance', label: 'Live Attendance', icon: Camera },
    { id: 'attendance-records', label: 'Attendance Records', icon: ClipboardList },
    { id: 'students', label: 'Enrolled Students', icon: Users },
    { id: 'register-student', label: 'Register Student', icon: UserPlus, adminOnly: true },
    { id: 'batch-register', label: 'Batch Register Students', icon: Upload, adminOnly: true },
    { id: 'manage-users', label: 'Manage Faculty & Users', icon: UserCog, adminOnly: true },
    { id: 'model-evaluation', label: 'Model Evaluation', icon: BarChart3 },
    { id: 'location-settings', label: 'Location Settings', icon: MapPin, adminOnly: true },
  ];

  const visibleItems = navItems.filter(item => !item.adminOnly || isAdmin);

  const handleSelect = (id: NavItem) => {
    setCurrentTab(id);
    setMobileMenuOpen(false);
  };

  return (
    <>
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 md:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      <aside
        className={`fixed md:sticky top-16 z-40 w-64 h-[calc(100vh-4rem)] bg-white border-r border-slate-200 flex flex-col justify-between transition-transform duration-200 ease-in-out md:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="p-4 space-y-1 overflow-y-auto">
          {/* Mobile Signed-in Identity Summary */}
          <div className="md:hidden mb-3 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
            <div className="font-semibold text-slate-900 truncate">{user.name}</div>
            <div className="text-slate-500 mt-0.5">
              {isAdmin ? 'Administrator' : 'Faculty'} · {user.username}
            </div>
          </div>

          <div className="px-3 py-2 text-xs font-medium text-slate-500">
            {isAdmin ? 'Administration & Attendance' : 'Classroom Navigation'}
          </div>

          {visibleItems.map(item => {
            const Icon = item.icon;
            const isActive = currentTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleSelect(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition cursor-pointer text-left ${
                  isActive
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${isActive ? 'text-teal-400' : 'text-slate-500'}`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="p-4 m-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-slate-800">
            <GraduationCap className="w-4 h-4 text-teal-600" />
            <span>B.Tech Capstone Project</span>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-500">
            Pretrained FaceNet 128-D L2 Gallery &amp; Haversine Campus Geofence System.
          </p>
          <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
            <span>40 Enrolled · τ* = 0.960</span>
            <span className="text-teal-700 font-medium">LBRCE</span>
          </div>
        </div>
      </aside>
    </>
  );
}
