import { useState, useEffect, useRef } from 'react';
import { 
  Users, 
  UserPlus, 
  Search, 
  Trash2, 
  Edit, 
  RefreshCw, 
  AlertCircle, 
  CheckCircle2, 
  ShieldAlert, 
  X,
  Fingerprint,
  Download,
  ImagePlus
} from 'lucide-react';
import {
  fetchStudents,
  deleteStudent,
  updateStudent,
  exportStudentsCsvApi,
  bulkUploadStudentPhotosApi,
  StudentData,
} from '../services/api.ts';

function isSafeDisplayImageUrl(url?: string | null): url is string {
  return Boolean(url && /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(url));
}

async function fileToCompactJpegDataUrl(file: File, maxDim = 320): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(`Unable to read image ${file.name}`));
      img.src = objectUrl;
    });
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context unavailable');
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface StudentsPageProps {
  isAdmin: boolean;
  onNavigateToRegister: () => void;
}

export function StudentsPage({ isAdmin, onNavigateToRegister }: StudentsPageProps) {
  const [students, setStudents] = useState<StudentData[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState<string>('');

  // Modals
  const [deleteTarget, setDeleteTarget] = useState<StudentData | null>(null);
  const [editTarget, setEditTarget] = useState<StudentData | null>(null);
  const [editName, setEditName] = useState<string>('');
  const [editDepartment, setEditDepartment] = useState<string>('');
  const [editSection, setEditSection] = useState<string>('');
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [exportingCsv, setExportingCsv] = useState<boolean>(false);
  const [uploadingPhotos, setUploadingPhotos] = useState<boolean>(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const bulkPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const loadStudents = async () => {
    setLoading(true);
    try {
      const data = await fetchStudents();
      setStudents(data);
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Failed to fetch registered students');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStudents();
  }, []);

  const handleExportCsv = async () => {
    setExportingCsv(true);
    setError(null);
    try {
      const blob = await exportStudentsCsvApi(false);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `lbrce_students_with_images_${Date.now()}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setSuccessMsg(`Exported ${students.length} student record(s) to CSV.`);
    } catch (err: any) {
      setError(err.message || 'Failed to export students CSV');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleBulkPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploadingPhotos(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const prepared: { filename: string; data_url: string }[] = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const dataUrl = await fileToCompactJpegDataUrl(file, 320);
        prepared.push({ filename: file.name, data_url: dataUrl });
      }

      let totalMatched = 0;
      const allUnmatched: string[] = [];
      for (let i = 0; i < prepared.length; i += 25) {
        const batch = prepared.slice(i, i + 25);
        const res = await bulkUploadStudentPhotosApi(batch);
        totalMatched += res.matched;
        if (Array.isArray(res.unmatched)) {
          allUnmatched.push(...res.unmatched);
        }
      }

      await loadStudents();
      if (totalMatched > 0) {
        setSuccessMsg(
          `Attached photos for ${totalMatched} student(s).` +
            (allUnmatched.length > 0
              ? ` ${allUnmatched.length} file(s) did not match an enrolled roll number.`
              : ' Click "Export CSV (with Images)" to download.')
        );
      } else {
        setError(
          `No uploaded filenames matched enrolled roll numbers (${allUnmatched.slice(0, 5).join(', ')}). Name files by roll number, e.g. P-24761A5401.jpg or 24761A5401.jpg.`
        );
      }
    } catch (err: any) {
      setError(err.message || 'Failed to attach student photos');
    } finally {
      setUploadingPhotos(false);
      if (bulkPhotoInputRef.current) bulkPhotoInputRef.current.value = '';
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setActionLoading(true);
    try {
      await deleteStudent(deleteTarget.student_id);
      setSuccessMsg(`Student ${deleteTarget.name} and associated facial embeddings purged successfully.`);
      setDeleteTarget(null);
      await loadStudents();
    } catch (err: any) {
      setError(err.message || 'Failed to delete student');
    } finally {
      setActionLoading(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setActionLoading(true);
    try {
      await updateStudent(editTarget.student_id, {
        name: editName.trim(),
        department: editDepartment.trim(),
        section: editSection.trim(),
      });
      setSuccessMsg(`Student ${editTarget.roll_number} updated.`);
      setEditTarget(null);
      await loadStudents();
    } catch (err: any) {
      setError(err.message || 'Failed to update student');
    } finally {
      setActionLoading(false);
    }
  };

  const openEditModal = (s: StudentData) => {
    setEditTarget(s);
    setEditName(s.name);
    setEditDepartment(s.department);
    setEditSection(s.section || 'A');
  };

  const filteredStudents = students.filter(s =>
    s.name.toLowerCase().includes(search.toLowerCase()) ||
    s.roll_number.toLowerCase().includes(search.toLowerCase()) ||
    s.department.toLowerCase().includes(search.toLowerCase())
  );

  const attachedPhotoCount = students.filter(s => isSafeDisplayImageUrl(s.photo_url)).length;
  const missingPhotoCount = Math.max(0, students.length - attachedPhotoCount);

  return (
    <div className="space-y-6">
      {/* Page Title & Register CTA */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Users className="w-6 h-6 text-teal-600" />
            <span>Enrolled Students Directory</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {isAdmin
              ? 'Manage student records and protected 128-dimensional biometric facial embedding profiles.'
              : 'View enrolled student records and verified biometric sample counts.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={handleExportCsv}
            disabled={students.length === 0 || exportingCsv}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition border border-slate-300 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exportingCsv ? 'Exporting...' : 'Export CSV (with Images)'}</span>
          </button>

          {isAdmin && (
            <>
              <input
                ref={bulkPhotoInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                onChange={handleBulkPhotoUpload}
                className="hidden"
              />
              <button
                onClick={() => bulkPhotoInputRef.current?.click()}
                disabled={uploadingPhotos || students.length === 0}
                className="px-3.5 py-2 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition border border-slate-300 cursor-pointer"
                title="Select student .jpg files named by roll number (e.g. P-24761A5401.jpg)"
              >
                <ImagePlus className="w-3.5 h-3.5 text-teal-600" />
                <span>{uploadingPhotos ? 'Attaching...' : 'Attach Student Photos'}</span>
              </button>

              <button
                onClick={onNavigateToRegister}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white rounded-lg text-xs font-semibold flex items-center gap-2 transition shadow-xs cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>Register New Student</span>
              </button>
            </>
          )}
        </div>
      </div>

      {successMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!loading && missingPhotoCount > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <span className="font-semibold">
              {attachedPhotoCount}/{students.length} student(s) have raw photos attached.
            </span>{' '}
            <span>
              Original dataset enrollment stored 128-D embeddings without raw images.{' '}
              {isAdmin
                ? 'Click "Attach Student Photos" and select your .jpg files (e.g. P-24761A5401.jpg) to embed photos into the CSV export.'
                : 'Contact an Admin to attach student photos for CSV image export.'}
            </span>
          </div>
        </div>
      )}

      {/* Search Bar */}
      <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-xs">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search enrolled students by name, roll number, or department..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-slate-300 text-slate-900 focus:ring-1 focus:ring-teal-500"
          />
        </div>
      </div>

      {/* Students Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-slate-500 flex flex-col items-center justify-center space-y-2">
            <RefreshCw className="w-6 h-6 animate-spin text-teal-600" />
            <p className="text-xs">Fetching enrolled students from database...</p>
          </div>
        ) : filteredStudents.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider font-semibold border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Student Name</th>
                  <th className="px-4 py-3">Roll Number</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Section</th>
                  <th className="px-4 py-3">Biometric Samples</th>
                  <th className="px-4 py-3">Registered On</th>
                  {isAdmin && <th className="px-4 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filteredStudents.map(s => (
                  <tr key={s.student_id} className="hover:bg-slate-50/80 transition">
                    <td className="px-4 py-3 font-medium text-slate-900 flex items-center gap-3">
                      {isSafeDisplayImageUrl(s.photo_url) ? (
                        <img
                          src={s.photo_url}
                          alt={s.name}
                          className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600 font-bold shrink-0">
                          {s.roll_number.slice(-2)}
                        </div>
                      )}
                      <span className="font-semibold">{s.name}</span>
                    </td>
                    <td className="px-4 py-3 font-mono font-medium text-slate-800">
                      {s.roll_number}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {s.department}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {s.section || 'A'}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-teal-800">
                        <Fingerprint className="w-3.5 h-3.5 text-teal-600" />
                        <span>{s.sample_count || 1} Vector(s)</span>
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-400 whitespace-nowrap text-[11px]">
                      {s.created_at ? s.created_at.slice(0, 10) : '2026-10-23'}
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => openEditModal(s)}
                            className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                            title="Edit Student"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setDeleteTarget(s)}
                            className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                            title="Purge Biometrics & Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-10 text-center text-slate-500 space-y-2">
            <Users className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-700">No students found</p>
            <p className="text-xs text-slate-400">
              No students enrolled matching "{search}".
            </p>
          </div>
        )}
      </div>

      {/* Edit Student Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-semibold text-sm text-slate-900">Edit Student Record</h3>
              <button onClick={() => setEditTarget(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Student Full Name</label>
                <input
                  type="text"
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Roll Number (Immutable)</label>
                <input
                  type="text"
                  value={editTarget.roll_number}
                  disabled
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-100 font-mono text-slate-500"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Department</label>
                <input
                  type="text"
                  value={editDepartment}
                  onChange={e => setEditDepartment(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Section</label>
                <input
                  type="text"
                  value={editSection}
                  onChange={e => setEditSection(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="px-4 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-medium"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete / Purge Biometric Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl border border-rose-200 space-y-4">
            <div className="flex items-center gap-3 text-rose-600">
              <ShieldAlert className="w-6 h-6 shrink-0" />
              <h3 className="font-semibold text-base text-slate-900">Purge Biometrics & Delete</h3>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to permanently delete <strong className="text-slate-900">{deleteTarget.name}</strong> ({deleteTarget.roll_number})?
              This will permanently purge all stored 128-D face embeddings and associated attendance history from the SQLite database.
            </p>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={actionLoading}
                className="px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium"
              >
                {actionLoading ? 'Purging...' : 'Purge Biometrics'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
