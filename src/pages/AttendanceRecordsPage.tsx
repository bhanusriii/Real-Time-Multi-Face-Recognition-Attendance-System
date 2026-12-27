import { useState, useEffect } from 'react';
import { 
  ClipboardList, 
  Search, 
  Download, 
  FileSpreadsheet, 
  Filter, 
  Calendar, 
  Building, 
  CheckCircle2, 
  AlertCircle, 
  RefreshCw,
  Clock
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { fetchAttendanceRecords, AttendanceRecord } from '../services/api.ts';

export function AttendanceRecordsPage() {
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState<string>('');
  const [department, setDepartment] = useState<string>('');
  const [status, setStatus] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');

  const loadRecords = async () => {
    setLoading(true);
    try {
      const data = await fetchAttendanceRecords({
        search: search.trim() || undefined,
        department: department || undefined,
        status: status || undefined,
        from_date: fromDate || undefined,
        to_date: toDate || undefined,
      });
      setRecords(data);
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Failed to load attendance records');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRecords();
  }, [department, status, fromDate, toDate]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loadRecords();
  };

  // Export to CSV
  const exportToCSV = () => {
    if (records.length === 0) return;
    const headers = [
      'Attendance ID',
      'Roll Number',
      'Student Name',
      'Department',
      'Section',
      'Date',
      'Time',
      'Session',
      'Status',
      'Confidence %',
      'Location Verified',
      'Distance (m)',
      'Method',
    ];

    const rows = records.map(r => [
      r.attendance_id,
      `"${r.roll_number}"`,
      `"${r.name}"`,
      `"${r.department}"`,
      `"${r.section}"`,
      r.attendance_date,
      r.attendance_time,
      `"${r.session_name}"`,
      r.status,
      r.recognition_confidence ? `${Math.round(r.recognition_confidence * 100)}%` : 'Manual',
      r.location_verified ? 'YES' : 'NO',
      r.distance_from_campus ?? '0',
      r.method,
    ]);

    const csvContent = [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `lbrce_attendance_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Export to Excel (.xlsx) using xlsx library
  const exportToExcel = () => {
    if (records.length === 0) return;

    const data = records.map(r => ({
      'Attendance ID': r.attendance_id,
      'Roll Number': r.roll_number,
      'Student Name': r.name,
      'Department': r.department,
      'Section': r.section,
      'Date': r.attendance_date,
      'Time': r.attendance_time,
      'Session': r.session_name,
      'Status': r.status,
      'Recognition Confidence': r.recognition_confidence ? `${Math.round(r.recognition_confidence * 100)}%` : 'Manual',
      'Campus Verified': r.location_verified ? 'Verified (In Campus)' : 'Unverified',
      'Distance From LBRCE (m)': r.distance_from_campus ?? 0,
      'Capture Method': r.method,
    }));

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Attendance');
    XLSX.writeFile(workbook, `LBRCE_Attendance_Report_${Date.now()}.xlsx`);
  };

  return (
    <div className="space-y-6">
      {/* Header and Export Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <ClipboardList className="w-6 h-6 text-teal-600" />
            <span>Attendance Master Records</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Query, filter, and export verified biometric attendance logs stored in SQLite database.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={exportToCSV}
            disabled={records.length === 0}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition border border-slate-300 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>

          <button
            onClick={exportToExcel}
            disabled={records.length === 0}
            className="px-3.5 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export Excel (.xlsx)</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white rounded-xl p-4 sm:p-5 border border-slate-200 shadow-xs space-y-4">
        <form onSubmit={handleSearchSubmit} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by student name or roll number (e.g. 21761A0501)..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-slate-300 text-slate-900 focus:ring-1 focus:ring-teal-500"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 bg-slate-900 text-white rounded-lg text-xs font-medium hover:bg-slate-800 transition shrink-0 cursor-pointer"
          >
            Search
          </button>
        </form>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs pt-1 border-t border-slate-100">
          <div>
            <label className="block text-slate-500 font-medium mb-1">Department</label>
            <select
              value={department}
              onChange={e => setDepartment(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-800 bg-white"
            >
              <option value="">All Departments</option>
              <option value="Computer Science and Engineering">CSE</option>
              <option value="Electronics & Communication Engg">ECE</option>
              <option value="Artificial Intelligence & Data Science">AI&DS</option>
              <option value="Information Technology">IT</option>
              <option value="Mechanical Engineering">MECH</option>
              <option value="Civil Engineering">CIVIL</option>
              <option value="Electrical & Electronics Engg">EEE</option>
            </select>
          </div>

          <div>
            <label className="block text-slate-500 font-medium mb-1">Status</label>
            <select
              value={status}
              onChange={e => setStatus(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-800 bg-white"
            >
              <option value="">All Statuses</option>
              <option value="PRESENT">PRESENT</option>
              <option value="ABSENT">ABSENT</option>
              <option value="LATE">LATE</option>
            </select>
          </div>

          <div>
            <label className="block text-slate-500 font-medium mb-1">From Date</label>
            <input
              type="date"
              value={fromDate}
              onChange={e => setFromDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-800 bg-white"
            />
          </div>

          <div>
            <label className="block text-slate-500 font-medium mb-1">To Date</label>
            <input
              type="date"
              value={toDate}
              onChange={e => setToDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-800 bg-white"
            />
          </div>
        </div>
      </div>

      {/* Records Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-slate-500 flex flex-col items-center justify-center space-y-2">
            <RefreshCw className="w-6 h-6 animate-spin text-teal-600" />
            <p className="text-xs">Loading records from database...</p>
          </div>
        ) : error ? (
          <div className="p-8 text-center text-rose-600 text-xs">{error}</div>
        ) : records.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider font-semibold border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Roll Number</th>
                  <th className="px-4 py-3">Student Name</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Date & Time</th>
                  <th className="px-4 py-3">Session</th>
                  <th className="px-4 py-3">Confidence</th>
                  <th className="px-4 py-3">Campus Geofence</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {records.map(rec => (
                  <tr key={rec.attendance_id} className="hover:bg-slate-50/80 transition">
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                      {rec.roll_number}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800">
                      {rec.name}
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {rec.department} ({rec.section})
                    </td>
                    <td className="px-4 py-3 text-slate-500 whitespace-nowrap">
                      {rec.attendance_date} • {rec.attendance_time}
                    </td>
                    <td className="px-4 py-3 text-slate-500 truncate max-w-[140px]">
                      {rec.session_name}
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 bg-slate-100 rounded text-slate-700 font-mono font-medium">
                        {rec.recognition_confidence ? `${Math.round(rec.recognition_confidence * 100)}%` : 'N/A'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {rec.location_verified ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Campus ({rec.distance_from_campus ? `${Math.round(rec.distance_from_campus)}m` : '0m'})</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] text-rose-700 font-medium">
                          <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                          <span>Unverified</span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-500 text-[11px]">
                      {rec.method === 'LIVE_CAMERA' ? 'Live Webcam' : rec.method === 'UPLOADED_PHOTO' ? 'Group Photo' : 'Video Scan'}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800">
                        {rec.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-10 text-center text-slate-500 space-y-2">
            <ClipboardList className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-700">No attendance records match your filters</p>
            <p className="text-xs text-slate-400">
              Try adjusting your search criteria, clearing filters, or marking attendance via Live Camera.
            </p>
          </div>
        )}

        <div className="p-3 bg-slate-50 border-t border-slate-200 text-xs text-slate-500 flex items-center justify-between">
          <span>Showing {records.length} record(s)</span>
          <span className="font-mono text-[11px]">Lakireddy Bali Reddy College of Engineering</span>
        </div>
      </div>
    </div>
  );
}
