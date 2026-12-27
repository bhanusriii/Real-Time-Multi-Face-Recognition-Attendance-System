import { useState, useEffect } from 'react';
import {
  Users,
  UserCheck,
  UserX,
  Percent,
  MapPin,
  ArrowRight,
  Camera,
  TrendingUp,
  Clock,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  BarChart3,
  UserCog,
  UserPlus,
  Upload,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  BarChart,
  Bar,
} from 'recharts';
import { AuthUser, fetchDashboard, DashboardResponse } from '../services/api.ts';

interface DashboardPageProps {
  user: AuthUser;
  onStartAttendance: () => void;
  onNavigateToBatchRegister: () => void;
  onNavigateToRecords: () => void;
  onNavigateToStudents: () => void;
  onNavigateToRegisterStudent: () => void;
  onNavigateToManageUsers: () => void;
  onNavigateToEvaluation: () => void;
  onNavigateToLocationSettings: () => void;
}

export function DashboardPage({
  user,
  onStartAttendance,
  onNavigateToBatchRegister,
  onNavigateToRecords,
  onNavigateToStudents,
  onNavigateToRegisterStudent,
  onNavigateToManageUsers,
  onNavigateToEvaluation,
  onNavigateToLocationSettings,
}: DashboardPageProps) {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const isAdmin = user.role === 'admin';

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await fetchDashboard();
      setData(res);
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Failed to load dashboard data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  if (loading && !data) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-slate-500 space-y-3">
        <RefreshCw className="w-8 h-8 animate-spin text-teal-600" />
        <p className="text-sm font-medium">Loading attendance analytics from SQLite...</p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="p-6 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 space-y-3">
        <div className="flex items-center gap-2 font-semibold">
          <AlertCircle className="w-5 h-5 text-rose-600" />
          <span>Error loading dashboard</span>
        </div>
        <p className="text-sm">{error}</p>
        <button
          onClick={loadData}
          className="px-4 py-2 bg-rose-600 text-white rounded-lg text-xs font-medium hover:bg-rose-500 transition cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const campus = data?.campusSettings;
  const trends = data?.trends || [];
  const deptData = data?.departmentBreakdown || [];

  return (
    <div className="space-y-6">
      {/* Top Role-Aware Welcome Banner & Primary CTA */}
      <div className="bg-slate-900 text-white rounded-2xl p-6 sm:p-8 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-6 border border-slate-800">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-medium text-teal-400">
            {isAdmin ? 'Administrator Governance Console' : 'Faculty Classroom Console'} ·{' '}
            {user.department || 'LBRCE, Mylavaram'}
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Welcome, {user.name}
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Pretrained FaceNet 128-D L2-normalized gallery ({data?.totalStudents ?? 0} enrolled
            students, calibrated cosine threshold τ* ={' '}
            {campus?.recognition_threshold?.toFixed(3) ?? '0.960'}) with mandatory{' '}
            {campus?.allowed_radius ?? 100}m Haversine campus geofencing.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
          {isAdmin ? (
            <button
              onClick={onNavigateToBatchRegister}
              className="inline-flex items-center justify-center gap-2 px-4 py-3 bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium rounded-xl text-xs transition border border-slate-700 cursor-pointer"
            >
              <Upload className="w-4 h-4 text-teal-400" />
              <span>Batch Register Students</span>
            </button>
          ) : (
            <button
              onClick={onNavigateToRecords}
              className="inline-flex items-center justify-center gap-2 px-4 py-3 bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium rounded-xl text-xs transition border border-slate-700 cursor-pointer"
            >
              <BarChart3 className="w-4 h-4 text-teal-400" />
              <span>Attendance Records</span>
            </button>
          )}

          <button
            onClick={onStartAttendance}
            className="inline-flex items-center justify-center gap-2.5 px-6 py-3 bg-teal-500 hover:bg-teal-400 text-slate-950 font-semibold rounded-xl text-sm transition cursor-pointer"
          >
            <Camera className="w-4 h-4" />
            <span>Start Attendance</span>
            <ArrowRight className="w-4 h-4 ml-0.5" />
          </button>
        </div>
      </div>

      {/* Role-Specific Quick Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        {isAdmin ? (
          <>
            <button
              onClick={onNavigateToRegisterStudent}
              className="p-3.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 flex items-center justify-between text-left transition cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <UserPlus className="w-4 h-4 text-teal-600 shrink-0" />
                <div>
                  <div className="font-semibold text-slate-900">Enroll New Student</div>
                  <div className="text-slate-500">Extract 128-D L2 FaceNet vectors</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400" />
            </button>

            <button
              onClick={onNavigateToBatchRegister}
              className="p-3.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 flex items-center justify-between text-left transition cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <Upload className="w-4 h-4 text-teal-600 shrink-0" />
                <div>
                  <div className="font-semibold text-slate-900">Batch Register Students</div>
                  <div className="text-slate-500">Enroll from multiple or group photos</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400" />
            </button>

            <button
              onClick={onNavigateToManageUsers}
              className="p-3.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 flex items-center justify-between text-left transition cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <UserCog className="w-4 h-4 text-teal-600 shrink-0" />
                <div>
                  <div className="font-semibold text-slate-900">Faculty &amp; Admin Accounts</div>
                  <div className="text-slate-500">
                    {data?.userSummary?.totalUsers ?? 1} registered staff user(s)
                  </div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400" />
            </button>
          </>
        ) : (
          <>
            <button
              onClick={onStartAttendance}
              className="p-3.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 flex items-center justify-between text-left transition cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <Camera className="w-4 h-4 text-teal-600 shrink-0" />
                <div>
                  <div className="font-semibold text-slate-900">Live Webcam Recognition</div>
                  <div className="text-slate-500">Real-time multi-student classroom scan</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400" />
            </button>

            <button
              onClick={onNavigateToStudents}
              className="p-3.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 flex items-center justify-between text-left transition cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <Users className="w-4 h-4 text-teal-600 shrink-0" />
                <div>
                  <div className="font-semibold text-slate-900">Enrolled Students Directory</div>
                  <div className="text-slate-500">View registered profiles &amp; export CSV</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400" />
            </button>

            <button
              onClick={onNavigateToRecords}
              className="p-3.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 flex items-center justify-between text-left transition cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <BarChart3 className="w-4 h-4 text-teal-600 shrink-0" />
                <div>
                  <div className="font-semibold text-slate-900">Export Attendance Reports</div>
                  <div className="text-slate-500">Download CSV &amp; Excel (.xlsx) sheets</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400" />
            </button>
          </>
        )}
      </div>

      {/* Metric Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
        <div
          onClick={onNavigateToStudents}
          className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs hover:border-slate-300 transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-medium">Registered Students</span>
            <Users className="w-4 h-4 text-slate-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900">{data?.totalStudents ?? 0}</div>
          <p className="text-xs text-slate-500 mt-1">Enrolled L2 FaceNet profiles</p>
        </div>

        <div
          onClick={onNavigateToRecords}
          className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs hover:border-slate-300 transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-medium">Present Today</span>
            <UserCheck className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold text-emerald-700">{data?.presentToday ?? 0}</div>
          <p className="text-xs text-slate-500 mt-1">Verified in today&apos;s sessions</p>
        </div>

        <div
          onClick={onNavigateToRecords}
          className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs hover:border-slate-300 transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-medium">Absent Today</span>
            <UserX className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-bold text-amber-700">{data?.absentToday ?? 0}</div>
          <p className="text-xs text-slate-500 mt-1">Pending attendance today</p>
        </div>

        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-medium">Attendance Rate</span>
            <Percent className="w-4 h-4 text-teal-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900">{data?.attendancePercentage ?? 0}%</div>
          <div className="w-full bg-slate-100 rounded-full h-1.5 mt-2 overflow-hidden">
            <div
              className="bg-teal-600 h-1.5 rounded-full transition-all duration-500"
              style={{ width: `${Math.min(100, data?.attendancePercentage || 0)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Geofencing Verification Summary */}
      <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0 mt-0.5">
            <MapPin className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-semibold text-slate-900 text-sm">
                {campus?.campus_name ||
                  'Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram'}
              </h3>
              <span className="text-xs text-slate-400">·</span>
              <span
                className={`text-xs font-semibold ${
                  campus?.coordinates_confirmed ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {campus?.coordinates_confirmed
                  ? 'Coordinates Confirmed'
                  : 'Coordinates Pending Admin Confirmation'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              {campus?.coordinates_confirmed &&
              campus.campus_latitude !== null &&
              campus.campus_longitude !== null
                ? `Confirmed Center: ${campus.campus_latitude.toFixed(6)}° N, ${campus.campus_longitude.toFixed(6)}° E · Permitted Radius: ${campus.allowed_radius}m · Max GPS Uncertainty: ±${campus.minimum_location_accuracy}m`
                : `Permitted Radius: ${campus?.allowed_radius ?? 100}m · Administrator must enter and confirm verified LBRCE coordinates in Location Settings before attendance writes succeed.`}
            </p>
          </div>
        </div>

        {isAdmin && (
          <button
            onClick={onNavigateToLocationSettings}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-medium shrink-0 transition cursor-pointer"
          >
            Configure Campus Coords
          </button>
        )}
      </div>

      {/* Charts Section */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-xl p-5 border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-teal-600" />
              <h3 className="font-semibold text-sm text-slate-900">7-Day Attendance Trend</h3>
            </div>
            <span className="text-xs text-slate-500">Daily present count</span>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trends} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="attendanceGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0D9488" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#0D9488" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                <XAxis
                  dataKey="date"
                  tickFormatter={val => val.slice(5)}
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    color: '#fff',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                  labelFormatter={lbl => `Date: ${lbl}`}
                  formatter={(val: any) => [`${val} Students`, 'Present']}
                />
                <Area
                  type="monotone"
                  dataKey="present"
                  stroke="#0D9488"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#attendanceGradient)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs">
          <h3 className="font-semibold text-sm text-slate-900 mb-4">Enrolled Students by Branch</h3>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={deptData}
                layout="vertical"
                margin={{ top: 5, right: 15, left: 10, bottom: 5 }}
              >
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F1F5F9" />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#64748B' }} allowDecimals={false} />
                <YAxis
                  dataKey="department"
                  type="category"
                  width={70}
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickFormatter={val => {
                    if (val.includes('Artificial')) return 'AI&DS';
                    if (val.includes('Computer')) return 'CSE';
                    if (val.includes('Electronics')) return 'ECE';
                    if (val.includes('Information')) return 'IT';
                    return val.slice(0, 6);
                  }}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    color: '#fff',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                  formatter={(val: any) => [`${val} Enrolled`, 'Total']}
                />
                <Bar dataKey="total" fill="#0F172A" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Recent Attendance Records */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-teal-600" />
            <h3 className="font-semibold text-sm text-slate-900">Recent Attendance Records</h3>
          </div>
          <button
            onClick={onNavigateToRecords}
            className="text-xs font-medium text-teal-600 hover:text-teal-700 flex items-center gap-1 cursor-pointer"
          >
            <span>View All Records</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {data?.recentRecords && data.recentRecords.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Roll Number</th>
                  <th className="px-4 py-3">Student Name</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Date &amp; Time</th>
                  <th className="px-4 py-3">Cosine Sim</th>
                  <th className="px-4 py-3">Geofence</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {data.recentRecords.map(rec => (
                  <tr key={rec.attendance_id} className="hover:bg-slate-50/80 transition">
                    <td className="px-4 py-3 font-mono font-medium text-slate-900">
                      {rec.roll_number}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800">{rec.name}</td>
                    <td className="px-4 py-3 text-slate-500">
                      {rec.department} ({rec.section})
                    </td>
                    <td className="px-4 py-3 text-slate-500 whitespace-nowrap">
                      {rec.attendance_date} · {rec.attendance_time}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700">
                      {rec.recognition_confidence
                        ? `${(rec.recognition_confidence * 100).toFixed(1)}%`
                        : 'Manual'}
                    </td>
                    <td className="px-4 py-3">
                      {rec.location_verified ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          <span>
                            Verified (
                            {rec.distance_from_campus !== null &&
                            rec.distance_from_campus !== undefined
                              ? `${Math.round(rec.distance_from_campus)}m`
                              : '0m'}
                            )
                          </span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] text-rose-700 font-medium">
                          <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                          <span>Unverified</span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-emerald-700">
                      {rec.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-8 text-center text-slate-500 space-y-2">
            <Clock className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-700">No attendance marked yet today</p>
            <p className="text-xs text-slate-500">
              {isAdmin
                ? 'Confirm verified LBRCE coordinates in Location Settings, then launch Live Attendance or upload a classroom group photo.'
                : 'Ensure campus geofence verification is active, then launch Live Attendance or upload a classroom group photo.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
