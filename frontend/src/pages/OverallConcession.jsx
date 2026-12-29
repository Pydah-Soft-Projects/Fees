import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import api from '../lib/api';
import Sidebar from './Sidebar';
import { Search, Filter, Trash2, Plus, User, Award, ShieldAlert, Check, Eye, Clock, CheckCircle, XCircle, Ban, Send, X, Pencil, Save, BookOpen, Printer, ChevronDown, ChevronUp, LayoutGrid, MessageSquare, Download, FileSpreadsheet, FileText } from 'lucide-react';
import * as XLSX from 'xlsx-js-style';
import { printHtmlDocument } from '../utils/printService';

// ─── Status badge helper ───────────────────────────────────────────────────
const requestRecency = (req) => {
    const created = new Date(req?.createdAt || 0).getTime();
    const updated = new Date(req?.updatedAt || 0).getTime();
    return Number.isFinite(updated) && updated > created ? updated : created;
};

const compareRequestsNewestFirst = (a, b) => requestRecency(b) - requestRecency(a);

const concessionEntryKey = (entry) => {
    const fhId = String(entry?.feeHeadId ?? '').trim();
    const year = Number(entry?.studentYear);
    const sem = entry?.semester === undefined || entry?.semester === null || entry?.semester === ''
        ? 'null'
        : Number(entry.semester);
    return `${fhId}_${year}_${sem}`;
};

const extractPendingAdmissions = (list = []) => {
    const set = new Set();
    (list || []).forEach(r => {
        if (r?.requestType === 'BULK' && Array.isArray(r.students)) {
            r.students.forEach(s => {
                if (s?.admissionNumber) set.add(s.admissionNumber);
            });
        } else if (r?.admissionNumber) {
            set.add(r.admissionNumber);
        }
    });
    return set;
};

/** One row per student: latest request metadata, latest value wins for the same fee head/year. */
const mergeRequestsByStudent = (list) => {
    const groups = new Map();
    (list || []).forEach((req) => {
        const key = req?.requestType === 'BULK'
            ? `__bulk_${req._id}`
            : (String(req.admissionNumber || '').trim().toLowerCase() || `__id_${req._id}`);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(req);
    });

    const merged = [];
    groups.forEach((items) => {
        const sorted = [...items].sort(compareRequestsNewestFirst);
        const nonInactive = sorted.filter((r) => r.status !== 'REJECTED' && r.status !== 'CANCELLED');
        const pool = nonInactive.length > 0 ? nonInactive : sorted;
        const pending = pool.filter((r) => r.status === 'PENDING');
        const primary = pending[0] || pool[0];

        if (sorted.length === 1) {
            merged.push({
                ...primary,
                mergedRequestCount: 1,
                editableConcessions: primary.concessions || []
            });
            return;
        }

        const concessionMap = new Map();
        [...pool].reverse().forEach((req) => {
            (req.concessions || []).forEach((entry) => {
                concessionMap.set(concessionEntryKey(entry), { ...entry });
            });
        });

        merged.push({
            ...primary,
            concessions: [...concessionMap.values()],
            editableConcessions: primary.concessions || [],
            remarks: primary.remarks || sorted.map((r) => r.remarks).filter(Boolean).join(' | ') || '',
            mergedRequestCount: sorted.length,
            mergedSources: sorted.map((r) => ({
                _id: r._id,
                status: r.status,
                createdAt: r.createdAt,
                remarks: r.remarks,
                requestedByName: r.requestedByName || r.requestedBy
            }))
        });
    });

    return merged.sort(compareRequestsNewestFirst);
};

const StatusBadge = ({ status }) => {
    const map = {
        PENDING:   { cls: 'bg-amber-50 text-amber-700 border-amber-200',       icon: <Clock size={11} />,        label: 'Pending'   },
        APPROVED:  { cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: <CheckCircle size={11} />, label: 'Approved'  },
        REJECTED:  { cls: 'bg-rose-50 text-rose-700 border-rose-200',          icon: <XCircle size={11} />,      label: 'Rejected'  },
        CANCELLED: { cls: 'bg-slate-100 text-slate-700 border-slate-300',      icon: <Ban size={11} />,          label: 'Cancelled' }
    };
    const { cls, icon, label } = map[status] || map.PENDING;
    return (
        <span className={`inline-flex items-center gap-1 border px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${cls}`}>
            {icon}{label}
        </span>
    );
};

const RosterSkeleton = () => (
    <div className="p-3 space-y-3 animate-pulse">
        {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-start gap-3 p-3 rounded-xl border border-slate-100 bg-white">
                <div className="w-8 h-8 rounded-full bg-slate-200 shrink-0"></div>
                <div className="flex-1 min-w-0 space-y-2">
                    <div className="h-3.5 bg-slate-200 rounded w-32"></div>
                    <div className="h-2.5 bg-slate-100 rounded w-24"></div>
                    <div className="flex gap-1.5 pt-1">
                        <div className="h-4 bg-blue-100 rounded w-10"></div>
                        <div className="h-4 bg-slate-100 rounded w-14"></div>
                    </div>
                </div>
            </div>
        ))}
    </div>
);

const ViewOverviewSkeleton = () => (
    <tr>
        <td colSpan="2" className="p-0">
            <div className="divide-y divide-slate-100 animate-pulse">
                {Array.from({ length: 5 }).map((_, i) => (
                    <div key={i} className="p-4 flex flex-col md:flex-row items-start gap-4">
                        <div className="w-full md:w-3/12 space-y-2">
                            <div className="h-4 bg-slate-200 rounded w-44"></div>
                            <div className="h-3 bg-slate-100 rounded w-28"></div>
                        </div>
                        <div className="w-full md:w-9/12 border border-slate-100 rounded-xl p-3 bg-slate-50/50 space-y-2">
                            <div className="h-5 bg-slate-200 rounded w-full"></div>
                            <div className="h-4 bg-slate-100 rounded w-5/6"></div>
                            <div className="h-4 bg-slate-100 rounded w-3/4"></div>
                        </div>
                    </div>
                ))}
            </div>
        </td>
    </tr>
);

const OverallConcession = () => {
    const user        = JSON.parse(localStorage.getItem('user')) || {};
    const permissions = user.permissions || [];
    const role        = user.role;
    const isSuperAdmin = String(role || '').trim().toLowerCase() === 'superadmin';
    const isAdminRole = role === 'superadmin' || role === 'admin';
    // Page path alone must NOT unlock all tabs. Only grant full legacy access when
    // the role has `/overall-concessions` and no tab-level sub-permissions yet.
    const OVERALL_CONC_SUBS = [
        'overall_concession_add_read',
        'overall_concession_add_write',
        'overall_concession_add',
        'overall_concession_view_read',
        'overall_concession_view_write',
        'overall_concession_view',
        'overall_concession_bulk_read',
        'overall_concession_bulk_write',
        'overall_concession_bulk',
        'overall_concession_requests_read',
        'overall_concession_requests_write',
        'overall_concession_requests', // legacy full requests access
    ];
    const hasPagePath = permissions.includes('/overall-concessions');
    const hasAnySub = OVERALL_CONC_SUBS.some(p => permissions.includes(p));
    const hasLegacyFull = hasPagePath && !hasAnySub;
    const canAddWrite = isAdminRole || hasLegacyFull
        || permissions.includes('overall_concession_add_write')
        || permissions.includes('overall_concession_add');
    const canAdd = canAddWrite || permissions.includes('overall_concession_add_read');
    const canViewWrite = isAdminRole || hasLegacyFull
        || permissions.includes('overall_concession_view_write')
        || permissions.includes('overall_concession_view');
    const canView = canViewWrite || hasPagePath || permissions.includes('overall_concession_view_read');
    const canBulkWrite = isAdminRole || hasLegacyFull
        || permissions.includes('overall_concession_bulk_write')
        || permissions.includes('overall_concession_bulk');
    const canBulk = canBulkWrite || permissions.includes('overall_concession_bulk_read');
    const isBulkBatchRestricted = !isSuperAdmin && Boolean(user.bulkLoadBatchRestricted) && canBulkWrite;
    const userAllowedBatches = Array.isArray(user.batches) ? user.batches : [];
    // Requests: write = all ops; read = view only (no approve/reject/edit)
    const canRequestsWrite = isAdminRole || hasLegacyFull
        || permissions.includes('overall_concession_requests_write')
        || permissions.includes('overall_concession_requests'); // legacy = write
    const canEditApprovedRequest = isAdminRole
        || permissions.includes('overall_concession_requests_write')
        || permissions.includes('overall_concession_requests');
    const canRequestsRead = canRequestsWrite
        || permissions.includes('overall_concession_requests_read');
    const canRequests = canRequestsRead;
    const hasPageAccess = isAdminRole || hasPagePath || canAdd || canView || canBulk || canRequests;

    const getFirstAllowedTab = () => {
        if (canAdd) return 'add';
        if (canView) return 'view';
        if (canBulk) return 'bulk';
        if (canRequests) return 'requests';
        return 'view';
    };

    // ── filter metadata ──────────────────────────────────────────────────
    const [metadata,    setMetadata]    = useState({});
    const [colleges,    setColleges]    = useState([]);
    const [courses,     setCourses]     = useState([]);
    const [branches,    setBranches]    = useState([]);
    const [batches,     setBatches]     = useState([]);
    const [feeHeads,    setFeeHeads]    = useState([]);
    const [courseYears, setCourseYears] = useState({});
    // ── filters & student list ───────────────────────────────────────────
    const [filters,     setFilters]     = useState({ college: '', course: '', branch: '', batch: '' });
    const [searchTerm,  setSearchTerm]  = useState('');
    const [students,    setStudents]    = useState([]);
    const [loading,     setLoading]     = useState(false);
    const [hasSearched, setHasSearched] = useState(false);

    // ── selected student & form state ────────────────────────────────────
    const [selectedStudent,  setSelectedStudent]  = useState(null);
    const [activeEditHeads,  setActiveEditHeads]  = useState([]);
    const [draftAmounts,     setDraftAmounts]     = useState({});
    const [concessionTypes,  setConcessionTypes]  = useState({});
    const [yearRemarks,      setYearRemarks]      = useState({});
    const [selectedNewHead,  setSelectedNewHead]  = useState('');
    const [isSaving,         setIsSaving]         = useState(false);

    // ── sorting states ────────────────────────────────────────────────────
    const [viewSortField, setViewSortField] = useState('pin_no'); // 'student_name' | 'admission_number' | 'pin_no'
    const [viewSortDir, setViewSortDir] = useState('asc'); // 'asc' | 'desc'
    const [bulkSortField, setBulkSortField] = useState(''); // 'student_name' | 'admission_number' | 'pin_no'
    const [bulkSortDir, setBulkSortDir] = useState('asc'); // 'asc' | 'desc'

    // ── bulk load options ─────────────────────────────────────────────────
    const [bulkApplyMode, setBulkApplyMode] = useState({}); // { [fhId]: 'single' | 'year' | 'all' }
    const [bulkRemarks, setBulkRemarks] = useState({}); // { [admissionNumber_yr]: string }
    const [bulkInitialAmounts, setBulkInitialAmounts] = useState({});
    const [bulkInitialTypes, setBulkInitialTypes] = useState({});
    const [bulkInitialRemarks, setBulkInitialRemarks] = useState({});
    const [bulkConfirmPayload, setBulkConfirmPayload] = useState(null);
    const [bulkEditStudents, setBulkEditStudents] = useState([]);
    const [bulkApprovedCells, setBulkApprovedCells] = useState(() => new Set());
    const [bulkQuotaFilter, setBulkQuotaFilter] = useState(''); // stud_type filter for bulk load
    const [quotaOptions,   setQuotaOptions]   = useState([]); // distinct quota codes from student_quotas table

    // ── selected student requests (Add/Manage tab) ────────────────────────
    const [studentRequests, setStudentRequests] = useState([]);
    const [studentRequestsLoading, setStudentRequestsLoading] = useState(false);

    const [successMessage,   setSuccessMessage]   = useState('');
    const [errorMessage,     setErrorMessage]     = useState('');
    const [isFormDirty,      setIsFormDirty]      = useState(false);
    const formDirtyRef = useRef(false);
    const bulkHeadDropRef = useRef(null);
    const viewFeeHeadDropRef = useRef(null);
    const viewYearDropRef = useRef(null);

    // ── tabs ─────────────────────────────────────────────────────────────
    const [activeTab, setActiveTab] = useState(getFirstAllowedTab);

    // ── requests tab state ───────────────────────────────────────────────
    const [requests,          setRequests]          = useState([]);
    const [requestsLoading,   setRequestsLoading]   = useState(false);
    const [reqStatusFilter,   setReqStatusFilter]   = useState('PENDING');
    const [reqFilters,        setReqFilters]        = useState({ college: '', course: '', branch: '', batch: '', quota: '' });
    const [reqCourses,        setReqCourses]        = useState([]);
    const [reqBranches,       setReqBranches]       = useState([]);
    const [reqSearchTerm,     setReqSearchTerm]     = useState('');
    const [selectedRequest,   setSelectedRequest]   = useState(null);
    const [approveBusy,       setApproveBusy]       = useState(false);
    const [rejectReason,      setRejectReason]      = useState('');
    const [rejectBusy,        setRejectBusy]        = useState(false);
    const [modalMode,         setModalMode]         = useState('view'); // 'view' | 'reject'
    const [modalTab,          setModalTab]          = useState('request'); // 'request' | 'structure'
    const [modalStructures,   setModalStructures]   = useState([]);
    const [modalStructuresLoading, setModalStructuresLoading] = useState(false);
    // editing the pending request entries inside the modal
    const [isEditingRequest,  setIsEditingRequest]  = useState(false);
    const [editRows,          setEditRows]          = useState([]); // [{ key, feeHeadId, concessionType, amounts: { year: value } }]
    const [editSaveBusy,      setEditSaveBusy]      = useState(false);
    const [editNewHeadId,     setEditNewHeadId]     = useState('');
    const [approveSuccess,    setApproveSuccess]    = useState(null); // { studentName, admissionNumber } | null
    // Reference editor (HRMS employees) inside request modal
    const [referenceDraft,       setReferenceDraft]       = useState('');
    const [refSearchTerm,        setRefSearchTerm]        = useState('');
    const [refSearchResults,     setRefSearchResults]     = useState([]);
    const [refSearchLoading,     setRefSearchLoading]     = useState(false);
    const [savedReferenceNames,  setSavedReferenceNames]  = useState([]);
    const [savedReferencesLoading, setSavedReferencesLoading] = useState(false);
    const [refDropdownOpen,      setRefDropdownOpen]      = useState(false);
    const [referenceSaveBusy,    setReferenceSaveBusy]    = useState(false);
    const [isEditingReference,   setIsEditingReference]   = useState(false);
    const [isEditingRemarks,     setIsEditingRemarks]     = useState(false);
    const [remarksDraft,          setRemarksDraft]          = useState('');
    const [remarksSaveBusy,       setRemarksSaveBusy]       = useState(false);
    const refSearchTimerRef = useRef(null);
    const refDropdownRef = useRef(null);
    const savedRefsCacheRef = useRef({ at: 0, names: [] });

    // Pagination for Concession Requests Tab
    const [reqCurrentPage, setReqCurrentPage] = useState(1);
    const [reqPerPage, setReqPerPage] = useState(10);

    useEffect(() => {
        setReqCurrentPage(1);
    }, [reqSearchTerm, reqStatusFilter, reqFilters]);

    // ── register tab state ────────────────────────────────────────────────
    const [regRequests,        setRegRequests]        = useState([]);
    const [regLoading,         setRegLoading]         = useState(false);
    const [regStatusFilter] = useState('APPROVED');
    const [regFilters,         setRegFilters]         = useState({ college: '', course: '', branch: '', batch: '' });
    const [regCourses,         setRegCourses]         = useState([]);
    const [regBranches,        setRegBranches]        = useState([]);
    const [regSearchTerm,      setRegSearchTerm]      = useState('');
    const [regExpandedId,      setRegExpandedId]      = useState(null);
    const [regPrintSingleBusy, setRegPrintSingleBusy] = useState(null);
    const [regPrintAllBusy,    setRegPrintAllBusy]    = useState(false);

    // ── bulk load tab state ────────────────────────────────────────────────
    const [bulkSelectedHeads,  setBulkSelectedHeads]  = useState([]);
    const [bulkStudents,       setBulkStudents]       = useState([]);
    const [bulkAmounts,        setBulkAmounts]        = useState({});
    const [bulkConcTypes,      setBulkConcTypes]      = useState({});
    const [bulkSaving,         setBulkSaving]         = useState(false);
    const [bulkLoaded,         setBulkLoaded]         = useState(false);
    const [bulkSuccess,        setBulkSuccess]        = useState('');
    const [bulkError,          setBulkError]          = useState('');
    const [bulkHeadDropOpen,   setBulkHeadDropOpen]   = useState(false);

    // ── view overview list filter + print / download ─────────────────────
    const [viewListMode,      setViewListMode]      = useState('all'); // 'all' | 'revised'
    const [viewQuotaFilter,   setViewQuotaFilter]    = useState('');
    const [viewSelectedYears, setViewSelectedYears]  = useState([]); // [] = All Years | [1, 2, ...]
    const [viewYearDropOpen,  setViewYearDropOpen]   = useState(false);
    const [viewSelectedFeeHeads, setViewSelectedFeeHeads] = useState([]);
    const [viewFeeHeadDropOpen, setViewFeeHeadDropOpen] = useState(false);
    const [viewFeeHeadSearch, setViewFeeHeadSearch] = useState('');
    const [viewPrintBusy,     setViewPrintBusy]     = useState(false);
    const [downloadModalOpen, setDownloadModalOpen] = useState(false);
    const [downloadScope,     setDownloadScope]     = useState('all');
    const [viewExcelBusy,     setViewExcelBusy]     = useState(false);
    const [includeNormalFees, setIncludeNormalFees] = useState(false);

    // ── pending requests map (admissionNumber → true) for badge ──────────
    const [pendingAdmSet, setPendingAdmSet] = useState(new Set());

    // ── helpers ──────────────────────────────────────────────────────────
    const markFormDirty = () => { formDirtyRef.current = true;  setIsFormDirty(true);  };
    const markFormClean = () => { formDirtyRef.current = false; setIsFormDirty(false); };

    const normalizeConcessionType = (type) =>
        String(type ?? 'REVISED').trim().toUpperCase() === 'CONCESSION' ? 'CONCESSION' : 'REVISED';
    const normalizeFeeHeadId = (id) => String(id ?? '').trim();
    const getRowConcessionType = (fhId) =>
        normalizeConcessionType(concessionTypes[normalizeFeeHeadId(fhId)] || 'REVISED');

    const resolveRevisedFeeHeadId = useCallback((rf) => {
        // Prefer feeHeadCode (business id) over Mongo ObjectId when both exist
        const code = (rf.feeHeadCode || '').trim().toUpperCase();
        if (code) {
            const byCode = feeHeads.find(h => (h.code || '').trim().toUpperCase() === code);
            if (byCode) return normalizeFeeHeadId(byCode._id);
        }
        const directId = normalizeFeeHeadId(rf.feeHeadId);
        if (directId) {
            const matched = feeHeads.find(h => normalizeFeeHeadId(h._id) === directId);
            return matched ? normalizeFeeHeadId(matched._id) : directId;
        }
        return '';
    }, [feeHeads]);

    const buildDraftKey = (feeHeadId, studentYear) =>
        `${normalizeFeeHeadId(feeHeadId)}_${Number(studentYear)}`;

    const getConcessionDisplayAmount = (rf) => {
        const raw = rf?.amount ?? rf?.revisedAmount;
        if (raw === undefined || raw === null || raw === '') return '';
        return String(raw);
    };

    const getFeeHeadName = (id, code = '') => {
        // Prefer code (business fee-head id) over ObjectId
        if (code) {
            const byCode = feeHeads.find(h => String(h.code || '').trim().toUpperCase() === String(code).trim().toUpperCase());
            if (byCode) return byCode.name;
        }
        let fh = feeHeads.find(h => normalizeFeeHeadId(h._id) === normalizeFeeHeadId(id));
        return fh ? fh.name : (code || 'Unknown Fee Component');
    };

    /** Prefer feeHeadCode (business id, e.g. OTH1) over feeHeadId (Mongo ObjectId). */
    const resolveFeeHeadDisplay = (entry) => {
        const storedCode = String(entry?.feeHeadCode || '').trim();
        const byCode = storedCode
            ? feeHeads.find(h => String(h.code || '').trim().toUpperCase() === storedCode.toUpperCase())
            : null;
        if (byCode) {
            return {
                feeHeadId: normalizeFeeHeadId(byCode._id),
                name: byCode.name || storedCode,
                code: byCode.code || storedCode
            };
        }
        const id = normalizeFeeHeadId(entry?.feeHeadId);
        const matched = id
            ? feeHeads.find(h => normalizeFeeHeadId(h._id) === id)
            : null;
        if (matched) {
            return {
                feeHeadId: id,
                name: matched.name || entry?.feeHeadName || matched.code || id,
                code: matched.code || ''
            };
        }
        return {
            feeHeadId: id || storedCode || '',
            name: entry?.feeHeadName || storedCode || id || 'Unknown Fee Component',
            code: storedCode
        };
    };

    const getYearSuffix = (yr) => {
        if (yr === 1) return '1st'; if (yr === 2) return '2nd';
        if (yr === 3) return '3rd'; return `${yr}th`;
    };

    const applyStudentConcessionsToForm = useCallback((student) => {
        if (!student) return;
        const revisedFees = student.revisedFees || [];
        const headIds = []; const initialDrafts = {}; const initialTypes = {}; const initialRemarks = {};
        revisedFees.forEach(rf => {
            const fhId = resolveRevisedFeeHeadId(rf);
            if (!fhId) return;
            if (!headIds.includes(fhId)) headIds.push(fhId);
            initialTypes[fhId] = normalizeConcessionType(rf.concessionType);
            const amountStr = getConcessionDisplayAmount(rf);
            if (amountStr !== '') initialDrafts[buildDraftKey(fhId, rf.studentYear)] = amountStr;
            if (rf.remarks) initialRemarks[rf.studentYear] = rf.remarks;
        });
        setActiveEditHeads(headIds);
        setDraftAmounts(initialDrafts);
        setConcessionTypes(initialTypes);
        setYearRemarks(initialRemarks);
        markFormClean();
    }, [resolveRevisedFeeHeadId]);

    useEffect(() => {
        const allowed = { add: canAdd, view: canView, bulk: canBulk, requests: canRequests, register: canRequests };
        if (!allowed[activeTab]) setActiveTab(getFirstAllowedTab());
    }, [canAdd, canView, canBulk, canRequests, activeTab]);

    // ── initial data load ────────────────────────────────────────────────
    useEffect(() => {
        if (!hasPageAccess) return;
        const fetchInitialData = async () => {
            try {
                const calls = [api.get('/students/metadata'), api.get('/fee-heads?all=true')];
                const [metaRes, headsRes] = await Promise.all(calls);
                const meta = metaRes.data.hierarchy || metaRes.data;
                setMetadata(meta);
                setColleges(Object.keys(meta || {}));
                setBatches(metaRes.data.batches || []);
                setFeeHeads(headsRes.data || []);
                setCourseYears(metaRes.data.courseYears || {});
                setQuotaOptions(metaRes.data.categories || []);} catch (err) { console.error('Error fetching initial data', err); }
        };
        fetchInitialData();
    }, [hasPageAccess]);

    useEffect(() => {
        if (!selectedStudent || formDirtyRef.current) return;
        applyStudentConcessionsToForm(selectedStudent);
    }, [selectedStudent?.admission_number, selectedStudent?.revisedFees, feeHeads.length, applyStudentConcessionsToForm]);

    useEffect(() => {
        const handleOutsideClick = (e) => {
            if (bulkHeadDropRef.current && !bulkHeadDropRef.current.contains(e.target)) {
                setBulkHeadDropOpen(false);
            }
            if (viewFeeHeadDropRef.current && !viewFeeHeadDropRef.current.contains(e.target)) {
                setViewFeeHeadDropOpen(false);
            }
            if (viewYearDropRef.current && !viewYearDropRef.current.contains(e.target)) {
                setViewYearDropOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutsideClick);
        return () => document.removeEventListener('mousedown', handleOutsideClick);
    }, []);

    const fetchRequests = useCallback(async (silent = false) => {
        if (!canRequests) return;
        if (!silent) setRequestsLoading(true);
        try {
            const courseId = reqFilters.college && reqFilters.course
                ? metadata[reqFilters.college]?.[reqFilters.course]?.course_id
                : undefined;
            const collegeId = reqFilters.college && reqFilters.course
                ? metadata[reqFilters.college]?.[reqFilters.course]?.college_id
                : (reqFilters.college ? metadata[reqFilters.college]?.[Object.keys(metadata[reqFilters.college] || {})[0]]?.college_id : undefined);

            const baseParams = {
                    status: reqStatusFilter || undefined,
                    college: reqFilters.college || undefined,
                    collegeId: collegeId || undefined,
                    course: reqFilters.course || undefined,
                    courseId: courseId || undefined,
                    branch: reqFilters.branch || undefined,
                    batch: reqFilters.batch || undefined,
                    category: reqFilters.quota || undefined
            };

            // 1. Fast load: first 50 requests
            const firstRes = await api.get('/overall-concessions/requests', {
                params: { ...baseParams, limit: 50 }
            });
            setRequests(firstRes.data);
            if (!silent) setRequestsLoading(false); // Turn off main spinner immediately

            // 2. Background load: fetch the rest
            const fullRes = await api.get('/overall-concessions/requests', {
                params: baseParams
            });
            setRequests(fullRes.data);
        } catch (err) {
            console.error('Error fetching requests', err);
            if (!silent) setRequestsLoading(false);
        }
    }, [canRequests, reqStatusFilter, reqFilters]);

    const filteredRequests = (() => {
        const q = reqSearchTerm.trim().toLowerCase();
        const clean = q.replace(/[^a-z0-9]/g, '');
        const searched = !q ? requests : requests.filter(r => {
            if (r.requestType === 'BULK' && Array.isArray(r.students)) {
                const labelMatch = String(r.studentName || '').toLowerCase().includes(q);
                const studentMatch = r.students.some(s => {
                    const sName = String(s.studentName || '').toLowerCase();
                    const sAdm = String(s.admissionNumber || '').toLowerCase();
                    const sPin = String(s.pinNo || '').toLowerCase();
                    return sName.includes(q) || sAdm.includes(q) || sPin.includes(q)
                        || (clean && sAdm.replace(/[^a-z0-9]/g, '').includes(clean))
                        || (clean && sPin.replace(/[^a-z0-9]/g, '').includes(clean));
                });
                return labelMatch || studentMatch;
            }
            const name = String(r.studentName || '').toLowerCase();
            const adm = String(r.admissionNumber || '').toLowerCase();
            const pin = String(r.pinNo || '').toLowerCase();
            const cleanAdm = adm.replace(/[^a-z0-9]/g, '');
            const cleanPin = pin.replace(/[^a-z0-9]/g, '');
            return name.includes(q)
                || adm.includes(q)
                || pin.includes(q)
                || (clean && cleanAdm.includes(clean))
                || (clean && cleanPin.includes(clean));
        });
        return mergeRequestsByStudent(searched);
    })();

    const totalRequestsCount = filteredRequests.length;
    const totalPagesCount = Math.ceil(totalRequestsCount / reqPerPage) || 1;
    const paginatedRequests = filteredRequests.slice((reqCurrentPage - 1) * reqPerPage, reqCurrentPage * reqPerPage);

    useEffect(() => {
        if (activeTab === 'requests') fetchRequests();
    }, [activeTab, fetchRequests]);

    // ── register tab: fetch ───────────────────────────────────────────────
    const fetchRegisterRequests = useCallback(async () => {
        setRegLoading(true);
        try {
            const courseId = regFilters.college && regFilters.course
                ? metadata[regFilters.college]?.[regFilters.course]?.course_id
                : undefined;
            const collegeId = regFilters.college && regFilters.course
                ? metadata[regFilters.college]?.[regFilters.course]?.college_id
                : (regFilters.college ? metadata[regFilters.college]?.[Object.keys(metadata[regFilters.college] || {})[0]]?.college_id : undefined);

            const res = await api.get('/overall-concessions/requests', {
                params: {
                    status:  regStatusFilter || undefined,
                    college: regFilters.college || undefined,
                    collegeId: collegeId || undefined,
                    course:  regFilters.course  || undefined,
                    courseId: courseId || undefined,
                    branch:  regFilters.branch  || undefined,
                    batch:   regFilters.batch   || undefined,
                    search:  regSearchTerm.trim() || undefined
                }
            });
            setRegRequests(res.data);
        } catch (err) { console.error('Error fetching register', err); }
        finally { setRegLoading(false); }
    }, [regStatusFilter, regFilters, regSearchTerm]);

    useEffect(() => {
        if (activeTab === 'register') fetchRegisterRequests();
    }, [activeTab, fetchRegisterRequests]);

    const handleRegCollegeChange = (e) => {
        const college = e.target.value;
        setRegFilters({ college, course: '', branch: '', batch: regFilters.batch });
        setRegCourses(college ? Object.keys(metadata[college] || {}) : []);
        setRegBranches([]);
    };
    const handleRegCourseChange = (e) => {
        const course = e.target.value;
        setRegFilters(f => ({ ...f, course, branch: '' }));
        if (course && regFilters.college) setRegBranches(metadata[regFilters.college][course]?.branches || []);
        else setRegBranches([]);
    };

    const handleRegPrintSingle = async (req, e) => {
        e.stopPropagation();
        setRegPrintSingleBusy(req._id);
        try {
            const res = await api.post('/print', {
                template: 'overall-concession-register',
                data: { request: req, generatedOn: new Date().toLocaleString('en-IN') }
            });
            printHtmlDocument(res.data);
        } catch (err) { alert('Print failed: ' + (err.response?.data?.message || err.message)); }
        finally { setRegPrintSingleBusy(null); }
    };

    const handleRegPrintAll = async () => {
        if (regRequests.length === 0) { alert('No records to print.'); return; }
        setRegPrintAllBusy(true);
        try {
            const res = await api.post('/print', {
                template: 'overall-concession-list',
                data: { requests: regRequests, filters: regFilters, generatedOn: new Date().toLocaleString('en-IN') }
            });
            printHtmlDocument(res.data);
        } catch (err) { alert('Print failed: ' + (err.response?.data?.message || err.message)); }
        finally { setRegPrintAllBusy(false); }
    };

    // ── View Overview print (All loaded students vs Revised-fees only) ──
    const getViewQuotaFilteredStudents = useCallback((list) => {
        if (!viewQuotaFilter) return list;
        const q = viewQuotaFilter.trim().toUpperCase();
        return list.filter((s) => String(s.stud_type || '').trim().toUpperCase() === q);
    }, [viewQuotaFilter]);

    const getEffectiveCourseDuration = useCallback((college, course, branch) => {
        if (college && course) {
            if (branch) {
                const branchDur = Number(metadata?.[college]?.[course]?.branchDetails?.[branch]?.total_years);
                if (Number.isFinite(branchDur) && branchDur > 0) return branchDur;
            }
            const courseDur = Number(metadata?.[college]?.[course]?.total_years);
            if (Number.isFinite(courseDur) && courseDur > 0) return courseDur;
        }
        if (course) {
            const fallbackDur = Number(courseYears?.[course]);
            if (Number.isFinite(fallbackDur) && fallbackDur > 0) return fallbackDur;
        }
        return 0;
    }, [metadata, courseYears]);

    // Available academic years in Overview header based on the top filters section (or loaded students)
    const overviewAvailableYears = useMemo(() => {
        const selectedCourseDur = getEffectiveCourseDuration(filters.college, filters.course, filters.branch);
        if (selectedCourseDur > 0) {
            return Array.from({ length: selectedCourseDur }, (_, i) => i + 1);
        }

        const yearsSet = new Set();
        let maxLoadedDur = 0;
        students.forEach((s) => {
            const dur = getEffectiveCourseDuration(s.college, s.course, s.branch);
            if (dur > maxLoadedDur) maxLoadedDur = dur;
            (s.revisedFees || []).forEach((rf) => {
                const yr = Number(rf.studentYear);
                if (Number.isFinite(yr) && yr > 0) yearsSet.add(yr);
            });
            if (includeNormalFees) {
                (s.standardFees || []).forEach((sf) => {
                    const yr = Number(sf.studentYear);
                    if (Number.isFinite(yr) && yr > 0) yearsSet.add(yr);
                });
            }
            (s.meritStatusRecords || s.merit_status || []).forEach((m) => {
                const yr = Number(m.student_year);
                if (Number.isFinite(yr) && yr > 0) yearsSet.add(yr);
            });
        });

        if (maxLoadedDur > 0) {
            const maxYr = Math.max(maxLoadedDur, yearsSet.size ? Math.max(...yearsSet) : 0);
            return Array.from({ length: maxYr }, (_, i) => i + 1);
        }

        if (yearsSet.size > 0) {
            return [...yearsSet].sort((a, b) => a - b);
        }

        if (filters.college && metadata?.[filters.college]) {
            const collegeCourses = Object.values(metadata[filters.college] || {});
            const maxCollegeDur = collegeCourses.reduce((mx, c) => Math.max(mx, Number(c?.total_years) || 0), 0);
            if (maxCollegeDur > 0) {
                return Array.from({ length: maxCollegeDur }, (_, i) => i + 1);
            }
        }

        return [];
    }, [filters.college, filters.course, filters.branch, metadata, students, includeNormalFees, getEffectiveCourseDuration]);

    useEffect(() => {
        setViewSelectedYears((prev) => {
            const next = prev.filter((yr) => overviewAvailableYears.includes(yr));
            return next.length === prev.length ? prev : next;
        });
    }, [overviewAvailableYears]);

    const toggleViewYear = (yr) => {
        const yrNum = Number(yr);
        setViewSelectedYears((prev) =>
            prev.includes(yrNum)
                ? prev.filter((x) => x !== yrNum)
                : [...prev, yrNum].sort((a, b) => a - b)
        );
    };

    const selectAllViewYears = () => {
        setViewSelectedYears([...overviewAvailableYears]);
    };

    const clearAllViewYears = () => {
        setViewSelectedYears([]);
    };

    const renderYearDropdown = () => (
        <div className="absolute right-0 sm:left-0 sm:right-auto z-50 mt-1.5 w-52 bg-white border border-slate-200 rounded-xl shadow-2xl p-2.5 text-xs text-slate-800">
            <div className="flex items-center justify-between pb-2 mb-1.5 border-b border-slate-100">
                <span className="font-bold text-slate-700 text-[10px] uppercase tracking-wider">
                    Years ({viewSelectedYears.length ? `${viewSelectedYears.length}/${overviewAvailableYears.length}` : 'All'})
                </span>
                {overviewAvailableYears.length > 0 && (
                    <div className="flex items-center gap-1.5 text-[10px]">
                        <button
                            type="button"
                            onClick={selectAllViewYears}
                            className="text-blue-600 hover:text-blue-800 font-bold px-1.5 py-0.5 rounded hover:bg-blue-50 cursor-pointer transition"
                        >
                            Select All
                        </button>
                        <span className="text-slate-300">|</span>
                        <button
                            type="button"
                            onClick={clearAllViewYears}
                            className="text-slate-500 hover:text-slate-700 font-bold px-1.5 py-0.5 rounded hover:bg-slate-100 cursor-pointer transition"
                        >
                            Clear
                        </button>
                    </div>
                )}
            </div>

            <div className="max-h-52 overflow-y-auto space-y-0.5">
                {overviewAvailableYears.length === 0 ? (
                    <div className="py-3 px-2 text-center text-slate-400 italic text-[11px]">
                        Select Course above or Load Students
                    </div>
                ) : (
                    overviewAvailableYears.map((yr) => {
                        const isChecked = viewSelectedYears.includes(yr);
                        return (
                            <label
                                key={yr}
                                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg cursor-pointer select-none transition ${
                                    isChecked ? 'bg-blue-50/70 text-blue-900 font-semibold' : 'hover:bg-slate-50 text-slate-700'
                                }`}
                            >
                                <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleViewYear(yr)}
                                    className="w-3.5 h-3.5 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
                                />
                                <span className="text-xs flex-1">{getYearSuffix(yr)} Year</span>
                            </label>
                        );
                    })
                )}
            </div>

            {viewSelectedYears.length > 0 && (
                <div className="pt-2 mt-1.5 border-t border-slate-100 flex items-center justify-between text-[11px]">
                    <span className="text-slate-500 font-medium">{viewSelectedYears.length} selected</span>
                    <button
                        type="button"
                        onClick={() => setViewYearDropOpen(false)}
                        className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg transition cursor-pointer"
                    >
                        Done
                    </button>
                </div>
            )}
        </div>
    );

    const studentHasRevisedInScope = useCallback((s, selectedYears = []) => {
        const hasYrFilter = Array.isArray(selectedYears) && selectedYears.length > 0;
        return (s.revisedFees || []).some(rf => {
            if (hasYrFilter && !selectedYears.includes(Number(rf.studentYear))) return false;
            const fhId = resolveRevisedFeeHeadId(rf) || normalizeFeeHeadId(rf.feeHeadId);
            return viewSelectedFeeHeads.length === 0 || viewSelectedFeeHeads.includes(fhId);
        });
    }, [resolveRevisedFeeHeadId, viewSelectedFeeHeads]);

    const buildOverviewExportData = useCallback((mode) => {
        const includeAll = mode === 'all';
        const selectedYears = [...viewSelectedYears].sort((a, b) => a - b);
        const hasYrFilter = selectedYears.length > 0;
        const quotaFiltered = getViewQuotaFilteredStudents(students);

        const selectedStudents = includeAll
            ? quotaFiltered
            : quotaFiltered.filter(s => {
                const hasRev = studentHasRevisedInScope(s, selectedYears);
                const hasStd = includeNormalFees && (s.standardFees || []).some(sf => {
                    if (hasYrFilter && !selectedYears.includes(Number(sf.studentYear))) return false;
                    const hid = normalizeFeeHeadId(sf.feeHeadId);
                    return viewSelectedFeeHeads.length === 0 || viewSelectedFeeHeads.includes(hid);
                });
                return hasRev || hasStd;
            });

        const requests = selectedStudents.map(s => ({
            _id: s.admission_number,
            studentName: s.student_name,
            admissionNumber: s.admission_number,
            pinNo: s.pin_no,
            quota: s.stud_type || 'Regular',
            college: s.college,
            course: s.course,
            branch: s.branch,
            batch: s.batch,
            meritStatusRecords: (s.meritStatusRecords || s.merit_status || [])
                .filter(m => !hasYrFilter || selectedYears.includes(Number(m.student_year))),
            concessions: (s.revisedFees || [])
                .filter(rf => !hasYrFilter || selectedYears.includes(Number(rf.studentYear)))
                .map(rf => {
                    const fhId = resolveRevisedFeeHeadId(rf) || normalizeFeeHeadId(rf.feeHeadId);
                    const amt = Number(rf.amount ?? rf.revisedAmount ?? 0);
                    return {
                        feeHeadId: fhId,
                        feeHeadCode: rf.feeHeadCode || '',
                        feeHeadName: getFeeHeadName(fhId, rf.feeHeadCode),
                        studentYear: rf.studentYear,
                        semester: rf.semester ?? null,
                        amount: amt,
                        concessionType: normalizeConcessionType(rf.concessionType),
                        remarks: rf.remarks || ''
                    };
                })
                .filter(c => Number.isFinite(c.amount) && c.amount >= 0),
            standardFees: (s.standardFees || [])
                .filter(sf => !hasYrFilter || selectedYears.includes(Number(sf.studentYear)))
                .map(sf => {
                    const fhId = normalizeFeeHeadId(sf.feeHeadId);
                    return {
                        feeHeadId: fhId,
                        feeHeadCode: sf.feeHeadCode || '',
                        feeHeadName: sf.feeHeadName || getFeeHeadName(fhId, sf.feeHeadCode),
                        studentYear: sf.studentYear,
                        semester: sf.semester ?? null,
                        amount: Number(sf.amount) || 0
                    };
                })
                .filter(sf => Number.isFinite(sf.amount) && sf.amount > 0)
        }));

        return { includeAll, selectedYears, selectedStudents, requests };
    }, [viewSelectedYears, getViewQuotaFilteredStudents, students, studentHasRevisedInScope, includeNormalFees, viewSelectedFeeHeads, resolveRevisedFeeHeadId, getFeeHeadName]);

    // Available fee heads for Overview tab
    const overviewAvailableFeeHeads = useMemo(() => {
        const set = new Set();
        students.forEach(s => {
            (s.revisedFees || []).forEach(rf => {
                const hid = resolveRevisedFeeHeadId(rf) || normalizeFeeHeadId(rf.feeHeadId);
                if (hid) set.add(hid);
            });
            if (includeNormalFees) {
                (s.standardFees || []).forEach(sf => {
                    const hid = normalizeFeeHeadId(sf.feeHeadId);
                    if (hid) set.add(hid);
                });
            }
        });
        if (set.size === 0) {
            feeHeads.forEach(fh => {
                const hid = normalizeFeeHeadId(fh._id);
                if (hid) set.add(hid);
            });
        }
        return Array.from(set).map(id => {
            const name = getFeeHeadName(id);
            const fhObj = feeHeads.find(h => normalizeFeeHeadId(h._id) === id);
            return {
                id,
                name,
                code: fhObj?.code || ''
            };
        }).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    }, [students, includeNormalFees, feeHeads, resolveRevisedFeeHeadId]);

    const toggleViewFeeHead = (id) => {
        setViewSelectedFeeHeads(prev =>
            prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
        );
    };

    const selectAllViewFeeHeads = () => {
        setViewSelectedFeeHeads(overviewAvailableFeeHeads.map(fh => fh.id));
    };

    const clearAllViewFeeHeads = () => {
        setViewSelectedFeeHeads([]);
    };

    const renderFeeHeadDropdown = (position = 'left') => {
        const filteredList = overviewAvailableFeeHeads.filter(fh => {
            if (!viewFeeHeadSearch.trim()) return true;
            const q = viewFeeHeadSearch.toLowerCase();
            return (fh.name || '').toLowerCase().includes(q) || (fh.code || '').toLowerCase().includes(q);
        });

        return (
            <div className={`absolute z-50 mt-1 w-72 bg-white border border-slate-300 rounded-xl shadow-2xl p-2.5 text-xs text-slate-800 ${position === 'right' ? 'right-0' : 'left-0'}`}>
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
                    <span className="font-bold text-slate-700 text-[11px] uppercase tracking-wider">
                        Fee Heads ({viewSelectedFeeHeads.length ? `${viewSelectedFeeHeads.length}/${overviewAvailableFeeHeads.length}` : 'All'})
                    </span>
                    <div className="flex items-center gap-1.5 text-[10px]">
                        <button
                            type="button"
                            onClick={selectAllViewFeeHeads}
                            className="text-blue-600 hover:text-blue-800 font-bold px-1.5 py-0.5 rounded hover:bg-blue-50 cursor-pointer transition"
                        >
                            Select All
                        </button>
                        <span className="text-slate-300">|</span>
                        <button
                            type="button"
                            onClick={clearAllViewFeeHeads}
                            className="text-slate-500 hover:text-slate-700 font-bold px-1.5 py-0.5 rounded hover:bg-slate-100 cursor-pointer transition"
                        >
                            Clear
                        </button>
                    </div>
                </div>

                {overviewAvailableFeeHeads.length > 5 && (
                    <div className="mb-2">
                        <input
                            type="text"
                            value={viewFeeHeadSearch}
                            onChange={(e) => setViewFeeHeadSearch(e.target.value)}
                            placeholder="Search fee head..."
                            className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500"
                        />
                    </div>
                )}

                <div className="max-h-56 overflow-y-auto space-y-0.5 pr-1 divide-y divide-slate-50">
                    {filteredList.length === 0 ? (
                        <div className="py-4 text-center text-slate-400 italic text-[11px]">No fee heads found</div>
                    ) : (
                        filteredList.map(fh => {
                            const isChecked = viewSelectedFeeHeads.includes(fh.id);
                            return (
                                <label
                                    key={fh.id}
                                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg cursor-pointer select-none transition ${
                                        isChecked ? 'bg-blue-50/70 text-blue-900 font-semibold' : 'hover:bg-slate-50 text-slate-700'
                                    }`}
                                >
                                    <input
                                        type="checkbox"
                                        checked={isChecked}
                                        onChange={() => toggleViewFeeHead(fh.id)}
                                        className="w-3.5 h-3.5 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
                                    />
                                    <span className="truncate flex-1 text-xs">{fh.name}</span>
                                    {fh.code && (
                                        <span className="text-[10px] text-slate-400 font-mono font-medium shrink-0">
                                            {fh.code}
                                        </span>
                                    )}
                                </label>
                            );
                        })
                    )}
                </div>

                {viewSelectedFeeHeads.length > 0 && (
                    <div className="pt-2 mt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                        <span className="text-slate-500 font-medium">{viewSelectedFeeHeads.length} selected</span>
                        <button
                            type="button"
                            onClick={() => setViewFeeHeadDropOpen(false)}
                            className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg transition cursor-pointer"
                        >
                            Done
                        </button>
                    </div>
                )}
            </div>
        );
    };

    const handleViewPrint = async (mode) => {
        const { includeAll, selectedYears, selectedStudents, requests } = buildOverviewExportData(mode);

        if (selectedStudents.length === 0) {
            alert(includeAll ? 'No students loaded to print.' : 'No revised-fee students to print.');
            return;
        }

        const effectiveDuration = getEffectiveCourseDuration(filters.college, filters.course, filters.branch);

        setViewPrintBusy(true);
        try {
            const res = await api.post('/print', {
                template: 'overall-concession-list',
                data: {
                    requests,
                    filters: {
                        ...filters,
                        quota: viewQuotaFilter || undefined,
                        selectedYears: selectedYears.length > 0 ? selectedYears : undefined,
                        courseYears: effectiveDuration || courseYears[filters.course] || undefined,
                        includeNormalFees: Boolean(includeNormalFees),
                        selectedFeeHeads: viewSelectedFeeHeads.length > 0 ? viewSelectedFeeHeads : undefined
                    },
                    generatedOn: new Date().toLocaleString('en-IN')
                }
            });
            printHtmlDocument(res.data);
            setDownloadModalOpen(false);
        } catch (err) {
            alert('Print failed: ' + (err.response?.data?.message || err.message));
        } finally {
            setViewPrintBusy(false);
        }
    };

    const handleViewExcel = async (mode) => {
        const { includeAll, selectedYears, selectedStudents, requests } = buildOverviewExportData(mode);

        if (selectedStudents.length === 0) {
            alert(includeAll ? 'No students loaded to export.' : 'No revised-fee students to export.');
            return;
        }

        setViewExcelBusy(true);
        try {

            const sortedReqs = [...requests].sort((a, b) => {
                const pinA = String(a.pinNo || a.pin_no || '').trim();
                const pinB = String(b.pinNo || b.pin_no || '').trim();
                const isInvalidA = !pinA || pinA === '-';
                const isInvalidB = !pinB || pinB === '-';

                if (isInvalidA && !isInvalidB) return 1;
                if (!isInvalidA && isInvalidB) return -1;
                if (!isInvalidA && !isInvalidB) {
                    const pinCmp = pinA.localeCompare(pinB, undefined, { numeric: true, sensitivity: 'base' });
                    if (pinCmp !== 0) return pinCmp;
                }

                const admA = String(a.admissionNumber || a.admission_number || '').trim();
                const admB = String(b.admissionNumber || b.admission_number || '').trim();
                const admCmp = admA.localeCompare(admB, undefined, { numeric: true, sensitivity: 'base' });
                if (admCmp !== 0) return admCmp;

                return String(a.studentName || a.student_name || '').localeCompare(String(b.studentName || b.student_name || ''));
            });

            // Union of fee heads across all students (identical to PDF template)
            const feeHeadMap = new Map();
            const yearsSet = new Set();
            sortedReqs.forEach((req) => {
                (req.concessions || []).forEach((c) => {
                    const yr = Number(c.studentYear);
                    if (Number.isFinite(yr) && yr > 0) yearsSet.add(yr);

                    const hid = String(c.feeHeadId);
                    if (!feeHeadMap.has(hid)) {
                        feeHeadMap.set(hid, {
                            name: c.feeHeadName || c.feeHeadCode || hid,
                            code: c.feeHeadCode || ''
                        });
                    }
                });
                if (includeNormalFees) {
                    (req.standardFees || []).forEach((sf) => {
                        const yr = Number(sf.studentYear);
                        if (Number.isFinite(yr) && yr > 0) yearsSet.add(yr);

                        const hid = String(sf.feeHeadId);
                        if (!feeHeadMap.has(hid)) {
                            feeHeadMap.set(hid, {
                                name: sf.feeHeadName || sf.feeHeadCode || hid,
                                code: sf.feeHeadCode || ''
                            });
                        }
                    });
                }
            });

            // Calculate popularity of fee heads across students
            const feeHeadPopularity = {};
            sortedReqs.forEach((req) => {
                (req.concessions || []).forEach((c) => {
                    const hid = String(c.feeHeadId);
                    if (hid) {
                        feeHeadPopularity[hid] = (feeHeadPopularity[hid] || 0) + 1;
                    }
                });
                if (includeNormalFees) {
                    (req.standardFees || []).forEach((sf) => {
                        const hid = String(sf.feeHeadId);
                        if (hid) {
                            feeHeadPopularity[hid] = (feeHeadPopularity[hid] || 0) + 1;
                        }
                    });
                }
            });

            let feeHeadEntries = [...feeHeadMap.entries()].sort((a, b) =>
                String(a[1].name || '').localeCompare(String(b[1].name || ''))
            );
            if (viewSelectedFeeHeads.length > 0) {
                feeHeadEntries = feeHeadEntries.filter(([fhId]) => viewSelectedFeeHeads.includes(fhId));
            }

            const courseYearsHint = getEffectiveCourseDuration(filters.college, filters.course, filters.branch) || Number(courseYears[filters.course]);
            let years = [...yearsSet].sort((a, b) => a - b);
            if (selectedYears.length > 0) {
                years = selectedYears;
            } else if (Number.isFinite(courseYearsHint) && courseYearsHint > 0) {
                years = Array.from({ length: courseYearsHint }, (_, i) => i + 1);
            } else if (years.length === 0) {
                years = [1, 2, 3, 4];
            }

            const amountLookup = {};
            const standardLookup = {};
            const remarksLookup = {};
            const meritLookup = {};
            sortedReqs.forEach((req) => {
                const adm = String(req.admissionNumber || '');
                if (!amountLookup[adm]) amountLookup[adm] = {};
                if (!standardLookup[adm]) standardLookup[adm] = {};
                if (!remarksLookup[adm]) remarksLookup[adm] = {};
                if (!meritLookup[adm]) meritLookup[adm] = {};

                (req.meritStatusRecords || req.merit_status || []).forEach((m) => {
                    const yr = Number(m.student_year);
                    if (Number.isFinite(yr) && yr > 0) {
                        meritLookup[adm][yr] = String(m.merit_status || '').trim().toUpperCase();
                    }
                });

                (req.concessions || []).forEach((c) => {
                    const hid = String(c.feeHeadId);
                    const yr = Number(c.studentYear);
                    if (!amountLookup[adm][hid]) amountLookup[adm][hid] = {};
                    amountLookup[adm][hid][yr] = {
                        amount: Number(c.amount ?? 0),
                        type: c.concessionType || 'REVISED'
                    };
                    if (c.remarks) {
                        remarksLookup[adm][yr] = c.remarks;
                    }
                });
                if (includeNormalFees) {
                    (req.standardFees || []).forEach((sf) => {
                        const hid = String(sf.feeHeadId);
                        const yr = Number(sf.studentYear);
                        if (!standardLookup[adm][hid]) standardLookup[adm][hid] = {};
                        standardLookup[adm][hid][yr] = Number(sf.amount ?? 0);
                    });
                }
            });

            const yrSfx = (yr) => yr === 1 ? '1st' : yr === 2 ? '2nd' : yr === 3 ? '3rd' : `${yr}th`;

            const filterParts = [];
            if (filters.college) filterParts.push(filters.college);
            if (filters.course)  filterParts.push(filters.course);
            if (filters.branch)  filterParts.push(filters.branch);
            if (filters.batch)   filterParts.push(`Batch ${filters.batch}`);
            if (selectedYears.length > 0) filterParts.push(`Years: ${selectedYears.map(yr => `${yrSfx(yr)} Year`).join(', ')}`);
            if (viewQuotaFilter) filterParts.push(`Quota: ${viewQuotaFilter}`);
            if (viewSelectedFeeHeads.length > 0) {
                filterParts.push(`Fee Heads: ${viewSelectedFeeHeads.map(getFeeHeadName).join(', ')}`);
            }
            const filterLabel = filterParts.length ? filterParts.join(' · ') : 'All Colleges / Courses / Branches';

            const totalCols = Math.max(8, 7 + feeHeadEntries.length + 1);

            const reportSubtitle = includeNormalFees
                ? 'OVERALL CONCESSION & STANDARD FEE STRUCTURE — COMBINED OVERVIEW'
                : 'OVERALL CONCESSION (REVISED FEES) — OVERVIEW';

            const aoa = [
                ['PYDAH GROUP OF COLLEGES'],
                [reportSubtitle],
                [`Filter: ${filterLabel} | Total Students: ${sortedReqs.length} | Generated On: ${new Date().toLocaleString('en-IN')}`],
                [],
                [
                    'S.No',
                    'Student Name',
                    'Adm No',
                    'PIN No',
                    'Quota',
                    'Year',
                    'Merit',
                    ...feeHeadEntries.map(([_, row]) => row.name || 'Fee Head'),
                    'Remarks'
                ]
            ];

            const merges = [
                { s: { r: 0, c: 0 }, e: { r: 0, c: totalCols - 1 } },
                { s: { r: 1, c: 0 }, e: { r: 1, c: totalCols - 1 } },
                { s: { r: 2, c: 0 }, e: { r: 2, c: totalCols - 1 } }
            ];

            sortedReqs.forEach((req, sIdx) => {
                const adm = String(req.admissionNumber || '');
                const studentAmounts = amountLookup[adm] || {};
                const studentStandards = standardLookup[adm] || {};
                const startRow = aoa.length;

                years.forEach((yr, yrIdx) => {
                    const feeCols = feeHeadEntries.map(([fhId]) => {
                        const cell = studentAmounts[fhId]?.[yr];
                        const stdAmt = studentStandards[fhId]?.[yr];

                        const hasStd = includeNormalFees && Number.isFinite(stdAmt) && stdAmt > 0;
                        const hasConc = Boolean(cell);

                        // If student had normal structure and revised/concession also, display both in the same column
                        if (hasStd && hasConc) {
                            const amt = Number(cell.amount ?? 0);
                            const isConc = String(cell.type || '').toUpperCase() === 'CONCESSION';
                            const tagText = isConc ? 'Conc.' : 'Rev.';
                            return `Org: ₹${stdAmt.toLocaleString('en-IN')} | ${tagText}: ${isConc ? '-' : ''}₹${amt.toLocaleString('en-IN')}`;
                        }

                        // If only revised or concession exists
                        if (hasConc) {
                            const amt = Number(cell.amount ?? 0);
                            const isConc = String(cell.type || '').toUpperCase() === 'CONCESSION';
                            const tagText = isConc ? 'Conc.' : 'Rev.';
                            return `${isConc ? '-' : ''}₹${amt.toLocaleString('en-IN')} (${tagText})`;
                        }

                        // If only normal fee structure exists, display standard fee amount without tags
                        if (hasStd) {
                            return `₹${stdAmt.toLocaleString('en-IN')}`;
                        }

                        return '—';
                    });

                    const remarks = remarksLookup[adm]?.[yr] || '—';
                    const meritVal = meritLookup[adm]?.[yr] || '—';

                    aoa.push([
                        yrIdx === 0 ? sIdx + 1 : '',
                        yrIdx === 0 ? (req.studentName || '—') : '',
                        yrIdx === 0 ? (req.admissionNumber || '—') : '',
                        yrIdx === 0 ? (req.pinNo || '—') : '',
                        yrIdx === 0 ? (req.quota || '—') : '',
                        `${yrSfx(yr)} Yr`,
                        meritVal,
                        ...feeCols,
                        remarks
                    ]);
                });

                const endRow = aoa.length - 1;
                if (endRow > startRow) {
                    merges.push({ s: { r: startRow, c: 0 }, e: { r: endRow, c: 0 } });
                    merges.push({ s: { r: startRow, c: 1 }, e: { r: endRow, c: 1 } });
                    merges.push({ s: { r: startRow, c: 2 }, e: { r: endRow, c: 2 } });
                    merges.push({ s: { r: startRow, c: 3 }, e: { r: endRow, c: 3 } });
                    merges.push({ s: { r: startRow, c: 4 }, e: { r: endRow, c: 4 } });
                }
            });

            aoa.push([]);
            aoa.push(['This is a computer-generated Overall Concession Report for internal records only.']);
            merges.push({ s: { r: aoa.length - 1, c: 0 }, e: { r: aoa.length - 1, c: totalCols - 1 } });

            const ws = XLSX.utils.aoa_to_sheet(aoa);
            ws['!merges'] = merges;
            ws['!cols'] = [
                { wch: 8 },  // S.No
                { wch: 28 }, // Student Name
                { wch: 16 }, // Adm No
                { wch: 16 }, // PIN No
                { wch: 12 }, // Quota
                { wch: 12 }, // Year
                { wch: 10 }, // Merit
                ...feeHeadEntries.map(([_, row]) => ({
                    wch: includeNormalFees
                        ? Math.max(26, (row.name || '').length + 6)
                        : Math.max(16, (row.name || '').length + 4)
                })),
                { wch: 25 }  // Remarks
            ];

            // ── Apply styling & colors with centered header section ──────────
            const borderThin = {
                top: { style: 'thin', color: { rgb: 'CBD5E1' } },
                bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
                left: { style: 'thin', color: { rgb: 'CBD5E1' } },
                right: { style: 'thin', color: { rgb: 'CBD5E1' } }
            };

            // Style Header Row 0: College Name (Centered in middle, Navy Blue, White bold text)
            for (let c = 0; c < totalCols; c++) {
                const ref = XLSX.utils.encode_cell({ r: 0, c });
                if (!ws[ref]) ws[ref] = { t: 's', v: '' };
                ws[ref].s = {
                    fill: { fgColor: { rgb: '1E3A8A' } },
                    font: { name: 'Arial', sz: 14, bold: true, color: { rgb: 'FFFFFF' } },
                    alignment: { horizontal: 'center', vertical: 'center' }
                };
            }

            // Style Header Row 1: Subtitle (Centered in middle, Royal Blue, White bold text)
            for (let c = 0; c < totalCols; c++) {
                const ref = XLSX.utils.encode_cell({ r: 1, c });
                if (!ws[ref]) ws[ref] = { t: 's', v: '' };
                ws[ref].s = {
                    fill: { fgColor: { rgb: '2563EB' } },
                    font: { name: 'Arial', sz: 11, bold: true, color: { rgb: 'FFFFFF' } },
                    alignment: { horizontal: 'center', vertical: 'center' }
                };
            }

            // Style Header Row 2: Filter Summary & Date (Centered in middle, Soft Ice Blue)
            for (let c = 0; c < totalCols; c++) {
                const ref = XLSX.utils.encode_cell({ r: 2, c });
                if (!ws[ref]) ws[ref] = { t: 's', v: '' };
                ws[ref].s = {
                    fill: { fgColor: { rgb: 'EFF6FF' } },
                    font: { name: 'Arial', sz: 9, bold: true, color: { rgb: '1E293B' } },
                    alignment: { horizontal: 'center', vertical: 'center' }
                };
            }

            // Style Table Header Row 4: Dark Slate background with white bold text
            for (let c = 0; c < totalCols; c++) {
                const ref = XLSX.utils.encode_cell({ r: 4, c });
                if (ws[ref]) {
                    ws[ref].s = {
                        fill: { fgColor: { rgb: '0F172A' } },
                        font: { name: 'Arial', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
                        alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
                        border: {
                            top: { style: 'medium', color: { rgb: '0F172A' } },
                            bottom: { style: 'medium', color: { rgb: '0F172A' } },
                            left: { style: 'thin', color: { rgb: '334155' } },
                            right: { style: 'thin', color: { rgb: '334155' } }
                        }
                    };
                }
            }

            // Style Data Rows
            let currentStudentRow = 0;
            sortedReqs.forEach((req, sIdx) => {
                const bgRgb = sIdx % 2 === 0 ? 'FFFFFF' : 'F8FAFC';
                years.forEach(() => {
                    const rowIdx = 5 + currentStudentRow;
                    currentStudentRow++;

                    for (let c = 0; c < totalCols; c++) {
                        const ref = XLSX.utils.encode_cell({ r: rowIdx, c });
                        if (!ws[ref]) ws[ref] = { t: 's', v: '' };
                        const val = String(ws[ref].v || '');

                        let fontColor = '1E293B';
                        let cellBg = bgRgb;
                        let isBold = false;
                        let alignH = 'center';

                        if (c === 0) { // S.No
                            alignH = 'center';
                            fontColor = '1E293B';
                            isBold = true;
                        } else if (c === 1) { // Student Name
                            alignH = 'left';
                            fontColor = '0F172A';
                            isBold = true;
                        } else if (c === 2) { // Adm No
                            alignH = 'center';
                            fontColor = '475569';
                        } else if (c === 3) { // PIN No
                            alignH = 'center';
                            fontColor = '0F172A';
                            isBold = true;
                        } else if (c === 4) { // Quota
                            alignH = 'center';
                            fontColor = '1D4ED8'; // Royal Blue
                            cellBg = sIdx % 2 === 0 ? 'EFF6FF' : 'E0EDFD'; // Subtle blue accent
                            isBold = true;
                        } else if (c === 5) { // Year
                            alignH = 'center';
                            fontColor = '334155';
                            isBold = true;
                        } else if (c === 6) { // Merit
                            alignH = 'center';
                            const mUpper = val.toUpperCase().trim();
                            if (mUpper === 'YES') {
                                fontColor = '047857'; // Deep Green
                                cellBg = 'DCFCE7';    // Soft light emerald fill
                                isBold = true;
                            } else if (mUpper === 'NO') {
                                fontColor = 'B91C1C'; // Red
                                cellBg = 'FEE2E2';    // Soft light rose fill
                                isBold = true;
                            } else {
                                fontColor = '94A3B8';
                                cellBg = bgRgb;
                                isBold = false;
                            }
                        } else if (c === totalCols - 1) { // Remarks
                            alignH = 'left';
                            fontColor = val === '—' ? '94A3B8' : '334155';
                        } else { // Fee heads (c >= 7 && c < totalCols - 1)
                            alignH = 'center';
                            const isConc = val.includes('Conc') || val.includes('(Conc.)');
                            const isRev = val.includes('Rev') || val.includes('(Rev.)');

                            if (isConc) {
                                fontColor = 'B45309'; // Rich Amber
                                cellBg = 'FEF3C7';    // Soft Warm Amber fill
                                isBold = true;
                            } else if (isRev) {
                                fontColor = '047857'; // Deep Emerald Green
                                cellBg = 'E6F4EA';    // Soft Light Green fill
                                isBold = true;
                            } else if (val === '—' || !val) {
                                fontColor = '94A3B8'; // Muted Gray
                                cellBg = bgRgb;
                            } else {
                                // Standard / normal fee structure
                                fontColor = '1E293B'; // Dark Slate
                                cellBg = 'F1F5F9';    // Soft Slate fill
                                isBold = true;
                            }
                        }

                        ws[ref].s = {
                            fill: { fgColor: { rgb: cellBg } },
                            font: { name: 'Arial', sz: 9, bold: isBold, color: { rgb: fontColor } },
                            alignment: { horizontal: alignH, vertical: 'center', wrapText: true },
                            border: borderThin
                        };
                    }
                });
            });

            // Style Footer Note
            const footerRowIdx = aoa.length - 1;
            for (let c = 0; c < totalCols; c++) {
                const ref = XLSX.utils.encode_cell({ r: footerRowIdx, c });
                if (!ws[ref]) ws[ref] = { t: 's', v: '' };
                ws[ref].s = {
                    font: { name: 'Arial', sz: 9, italic: true, color: { rgb: '64748B' } },
                    alignment: { horizontal: 'center', vertical: 'center' }
                };
            }

            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'ConcessionsOverview');

            const fileCollege = (filters.college || 'College').replace(/[^a-zA-Z0-9_-]/g, '_');
            const fileCourse = (filters.course || 'Course').replace(/[^a-zA-Z0-9_-]/g, '_');
            const fileBatch = (filters.batch || 'Batch').replace(/[^a-zA-Z0-9_-]/g, '_');
            const fileYear = selectedYears.length > 0 ? `_${selectedYears.map(yr => yrSfx(yr)).join('_')}Yr` : '';
            const fileScope = mode === 'revised' ? 'RevisedOnly' : 'All';
            const fileName = `Overall_Concessions_${fileCollege}_${fileCourse}_${fileBatch}${fileYear}_${fileScope}${includeNormalFees ? '_Combined' : ''}.xlsx`;

            const rawBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
            const cfb = XLSX.CFB?.read(new Uint8Array(rawBytes), { type: 'array' });
            const sheetEntry = cfb ? XLSX.CFB.find(cfb, '/xl/worksheets/sheet1.xml') : null;
            if (sheetEntry && sheetEntry.content) {
                let xml = new TextDecoder().decode(new Uint8Array(sheetEntry.content));
                const paneXml = '<pane ySplit="5" topLeftCell="A6" activePane="bottomLeft" state="frozen"/>';
                if (/<sheetView([^>]*)\/>/.test(xml)) {
                    xml = xml.replace(/<sheetView([^>]*)\/>/, `<sheetView$1>${paneXml}</sheetView>`);
                } else if (xml.includes('</sheetView>')) {
                    xml = xml.replace('</sheetView>', `${paneXml}</sheetView>`);
                }
                const encoded = new TextEncoder().encode(xml);
                sheetEntry.content = encoded;
                sheetEntry.size = encoded.length;
                const outBytes = XLSX.CFB.write(cfb, { type: 'array', fileType: 'zip' });
                const blob = new Blob([new Uint8Array(outBytes)], {
                    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = fileName;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
            } else {
                XLSX.writeFile(wb, fileName);
            }
            setDownloadModalOpen(false);
        } catch (err) {
            alert('Excel export failed: ' + (err.message || 'Unknown error'));
        } finally {
            setViewExcelBusy(false);
        }
    };

    const closeRequestModal = () => {
        setSelectedRequest(null);
        setModalMode('view');
        setModalTab('request');
        setRejectReason('');
        setModalStructures([]);
        setIsEditingRequest(false);
        setEditRows([]);
        setBulkEditStudents([]);
        setEditNewHeadId('');
        setReferenceDraft('');
        setRefSearchTerm('');
        setRefSearchResults([]);
        setRefDropdownOpen(false);
        setReferenceSaveBusy(false);
        setIsEditingReference(false);
        setIsEditingRemarks(false);
        setRemarksDraft('');
        if (refSearchTimerRef.current) clearTimeout(refSearchTimerRef.current);
    };

    const fetchModalFeeStructures = async (req) => {
        if (!req) return;
        setModalStructuresLoading(true);
        try {
            const bulkQuotas = req.requestType === 'BULK'
                ? [...new Set((req.students || []).map(st => String(st.studentQuota || st.category || '').trim()).filter(Boolean))]
                : [];
            const categoryParam = req.requestType === 'BULK'
                ? (bulkQuotas.length === 1 ? bulkQuotas[0] : (req.category && req.category !== 'Regular' ? req.category : undefined))
                : (req.studentQuota || undefined);
            const res = await api.get('/fee-structures', {
                params: {
                    college: req.college || undefined,
                    course: req.course || undefined,
                    branch: req.branch || undefined,
                    batch: req.batch || undefined,
                    category: categoryParam
                }
            });
            setModalStructures(Array.isArray(res.data) ? res.data : []);
        } catch (err) {
            console.error('Error fetching fee structures for modal', err);
            setModalStructures([]);
        } finally {
            setModalStructuresLoading(false);
        }
    };

    const loadSavedReferenceNames = useCallback(async () => {
        const now = Date.now();
        if (now - savedRefsCacheRef.current.at < 60000 && savedRefsCacheRef.current.names.length > 0) {
            setSavedReferenceNames(savedRefsCacheRef.current.names);
            return;
        }
        setSavedReferencesLoading(true);
        try {
            const res = await api.get('/admissions/reference-names');
            const names = Array.isArray(res.data?.data?.names)
                ? res.data.data.names
                : (Array.isArray(res.data?.names) ? res.data.names : []);
            savedRefsCacheRef.current = { at: now, names };
            setSavedReferenceNames(names);
        } catch (err) {
            console.error('Saved reference names load failed', err);
            setSavedReferenceNames([]);
        } finally {
            setSavedReferencesLoading(false);
        }
    }, []);

    const loadReferenceEmployees = useCallback(async (term = '') => {
        const q = String(term || '').trim();
        if (q.length < 2) {
            setRefSearchResults([]);
            setRefSearchLoading(false);
            return;
        }
        setRefSearchLoading(true);
        try {
            const res = await api.get('/employees/search', { params: { name: q } });
            setRefSearchResults(Array.isArray(res.data) ? res.data : []);
        } catch (err) {
            console.error('Employee search failed', err);
            setRefSearchResults([]);
        } finally {
            setRefSearchLoading(false);
        }
    }, []);

    const handleReferenceSearchChange = (value) => {
        setRefSearchTerm(value);
        setRefDropdownOpen(true);
        if (refSearchTimerRef.current) clearTimeout(refSearchTimerRef.current);
        if (String(value || '').trim().length >= 2) {
            refSearchTimerRef.current = setTimeout(() => {
                void loadReferenceEmployees(value);
            }, 250);
        } else {
            setRefSearchResults([]);
            setRefSearchLoading(false);
        }
    };

    const selectReferenceEmployee = (emp) => {
        const name = String(emp?.employee_name || '').trim();
        if (!name) return;
        setReferenceDraft(name);
        setRefSearchTerm('');
        setRefDropdownOpen(false);
    };

    const selectSavedReference = (name) => {
        setReferenceDraft(String(name || '').trim());
        setRefSearchTerm('');
        setRefDropdownOpen(false);
    };

    const filteredSavedReferenceNames = useMemo(() => {
        const q = refSearchTerm.trim().toLowerCase();
        if (!q) return savedReferenceNames;
        return savedReferenceNames.filter((name) => name.toLowerCase().includes(q));
    }, [savedReferenceNames, refSearchTerm]);

    const saveRequestReference = async () => {
        if (!selectedRequest?._id) return;
        const next = String(referenceDraft || '').trim();
        const current = String(selectedRequest.referenceName || '').trim();
        if (next === current) return;
        setReferenceSaveBusy(true);
        setErrorMessage('');
        try {
            const res = await api.put(`/overall-concessions/requests/${selectedRequest._id}/reference`, {
                referenceName: next
            });
            const savedName = String(res.data?.referenceName ?? next).trim();
            setSelectedRequest((prev) => (prev ? { ...prev, referenceName: savedName } : prev));
            setRequests((prev) => prev.map((r) => (
                String(r.admissionNumber || '').trim() === String(selectedRequest.admissionNumber || '').trim()
                    ? { ...r, referenceName: savedName }
                    : r
            )));
            setReferenceDraft(savedName);
            setIsEditingReference(false);
            setRefDropdownOpen(false);
            setRefSearchTerm('');
        } catch (err) {
            console.error('Failed to update reference', err);
            setErrorMessage(err.response?.data?.message || 'Failed to update reference');
        } finally {
            setReferenceSaveBusy(false);
        }
    };

    useEffect(() => {
        const onDocClick = (e) => {
            if (!refDropdownRef.current) return;
            if (!refDropdownRef.current.contains(e.target)) {
                setRefDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', onDocClick);
        return () => document.removeEventListener('mousedown', onDocClick);
    }, []);

    const openRequestModal = (req) => {
        setSelectedRequest(req);
        setModalMode('view');
        setModalTab('request');
        setRejectReason('');
        setErrorMessage('');
        setIsEditingRequest(false);
        setEditRows([]);
        setBulkEditStudents([]);
        setEditNewHeadId('');
        setReferenceDraft(String(req?.referenceName || '').trim());
        setRemarksDraft(String(req?.remarks || '').trim());
        setIsEditingRemarks(false);
        setRefSearchTerm('');
        setRefSearchResults([]);
        setRefDropdownOpen(false);
        setIsEditingReference(false);
        fetchModalFeeStructures(req);
    };

    const startEditingReference = () => {
        setReferenceDraft(String(selectedRequest?.referenceName || '').trim());
        setRefSearchTerm('');
        setRefSearchResults([]);
        setIsEditingReference(true);
        setRefDropdownOpen(true);
        void loadSavedReferenceNames();
    };

    const cancelEditingReference = () => {
        setReferenceDraft(String(selectedRequest?.referenceName || '').trim());
        setRefSearchTerm('');
        setRefSearchResults([]);
        setRefDropdownOpen(false);
        setIsEditingReference(false);
        if (refSearchTimerRef.current) clearTimeout(refSearchTimerRef.current);
    };

    // ── edit request entries inside the modal ─────────────────────────────
    const buildEditRowsFromRequest = (req) => {
        const grouped = new Map();
        (req.editableConcessions || req.concessions || []).forEach(c => {
            const fhId = normalizeFeeHeadId(c.feeHeadId);
            if (!grouped.has(fhId)) {
                grouped.set(fhId, {
                    key: `${fhId}_${grouped.size}`,
                    feeHeadId: fhId,
                    concessionType: normalizeConcessionType(c.concessionType || 'REVISED'),
                    years: {}
                });
            }
            const row = grouped.get(fhId);
            row.years[Number(c.studentYear)] = String(c.amount ?? '');
            row.concessionType = normalizeConcessionType(c.concessionType || row.concessionType);
        });
        return [...grouped.values()];
    };

    const startEditingRequest = () => {
        if (!selectedRequest) return;
        setEditRows(buildEditRowsFromRequest(selectedRequest));
        setEditNewHeadId('');
        setIsEditingRequest(true);
        setModalMode('view');
        setModalTab('request');
        setRejectReason('');
        setErrorMessage('');
    };

    const cancelEditingRequest = () => {
        setIsEditingRequest(false);
        setEditRows([]);
        setBulkEditStudents([]);
        setEditNewHeadId('');
    };

    const updateEditRow = (key, patch) => {
        setEditRows(rows => rows.map(r => (r.key === key ? { ...r, ...patch } : r)));
    };

    const updateEditAmount = (key, year, value) => {
        setEditRows(rows => rows.map(r => (
            r.key === key ? { ...r, years: { ...r.years, [year]: value } } : r
        )));
    };

    const removeEditRow = (key) => setEditRows(rows => rows.filter(r => r.key !== key));

    const addEditRow = () => {
        if (!editNewHeadId) return;
        if (editRows.some(r => r.feeHeadId === normalizeFeeHeadId(editNewHeadId))) return;
        setEditRows(rows => [...rows, {
            key: `${editNewHeadId}_${Date.now()}`,
            feeHeadId: normalizeFeeHeadId(editNewHeadId),
            concessionType: 'REVISED',
            years: {}
        }]);
        setEditNewHeadId('');
    };

    const saveEditedRequest = async () => {
        if (!selectedRequest) return;
        const payload = [];
        editRows.forEach(row => {
            const fh = feeHeads.find(h => normalizeFeeHeadId(h._id) === row.feeHeadId);
            Object.entries(row.years).forEach(([yr, val]) => {
                if (val === undefined || val === null || String(val).trim() === '') return;
                payload.push({
                    feeHeadId: row.feeHeadId,
                    feeHeadCode: fh?.code || '',
                    studentYear: Number(yr),
                    semester: null,
                    amount: Number(val),
                    concessionType: normalizeConcessionType(row.concessionType)
                });
            });
        });

        if (payload.length === 0) {
            setErrorMessage('Enter at least one amount before saving.');
            setTimeout(() => setErrorMessage(''), 5000);
            return;
        }

        setEditSaveBusy(true);
        try {
            const res = await api.put(`/overall-concessions/requests/${selectedRequest._id}`, { concessions: payload });
            const updated = res.data.request;
            setSelectedRequest(prev => ({ ...prev, ...updated, studentQuota: updated.studentQuota || prev.studentQuota }));
            setRequests(list => list.map(r => (r._id === updated._id
                ? { ...r, ...updated, studentQuota: updated.studentQuota || r.studentQuota }
                : r)));
            if (selectedStudent?.admission_number) {
                fetchStudentRequests(selectedStudent.admission_number);
                fetchStudents();
            }
            setIsEditingRequest(false);
            setEditRows([]);
            setSuccessMessage('Request updated successfully.');
            setTimeout(() => setSuccessMessage(''), 3000);
        } catch (err) {
            const data = err.response?.data;
            const warningText = Array.isArray(data?.warnings) && data.warnings.length ? data.warnings.join(' ') : '';
            setErrorMessage(warningText || data?.message || 'Failed to update request.');
            setTimeout(() => setErrorMessage(''), 8000);
        } finally { setEditSaveBusy(false); }
    };

    const startEditingBulkRequest = () => {
        if (!selectedRequest || selectedRequest.requestType !== 'BULK') return;
        const cloned = (selectedRequest.students || []).map(st => ({
            ...st,
            concessions: (st.concessions || []).map(c => ({
                ...c,
                amount: String(c.amount ?? ''),
                concessionType: normalizeConcessionType(c.concessionType || 'REVISED'),
                remarks: c.remarks || ''
            }))
        }));
        setBulkEditStudents(cloned);
        setIsEditingRequest(true);
        setErrorMessage('');
    };

    const cancelEditingBulkRequest = () => {
        setIsEditingRequest(false);
        setBulkEditStudents([]);
        setErrorMessage('');
    };

    const updateBulkEditEntry = (admNo, cIdx, field, value) => {
        setBulkEditStudents(prev => prev.map(st => {
            if (st.admissionNumber !== admNo) return st;
            const nextConcs = st.concessions.map((c, idx) => idx === cIdx ? { ...c, [field]: value } : c);
            return { ...st, concessions: nextConcs };
        }));
    };

    const removeBulkEditEntry = (admNo, cIdx) => {
        setBulkEditStudents(prev => prev
            .map(st => st.admissionNumber !== admNo ? st : {
                ...st,
                concessions: st.concessions.filter((_, idx) => idx !== cIdx)
            })
            .filter(st => st.concessions.length > 0)
        );
    };

    const saveEditedBulkRequest = async () => {
        if (!selectedRequest || selectedRequest.requestType !== 'BULK') return;
        const payloadStudents = bulkEditStudents
            .map(st => ({
                admissionNumber: st.admissionNumber,
                studentName: st.studentName,
                pinNo: st.pinNo,
                concessions: (st.concessions || [])
                    .filter(c => c.amount !== '' && c.amount !== null && c.amount !== undefined && Number.isFinite(Number(c.amount)))
                    .map(c => ({
                        feeHeadId: normalizeFeeHeadId(c.feeHeadId),
                        feeHeadCode: c.feeHeadCode || '',
                        studentYear: Number(c.studentYear),
                        semester: c.semester ?? null,
                        amount: Number(c.amount),
                        concessionType: normalizeConcessionType(c.concessionType),
                        remarks: c.remarks || ''
                    }))
            }))
            .filter(st => st.concessions.length > 0);

        if (payloadStudents.length === 0) {
            setErrorMessage('At least one student with a valid amount is required.');
            setTimeout(() => setErrorMessage(''), 5000);
            return;
        }

        setEditSaveBusy(true);
        try {
            const res = await api.put(`/overall-concessions/requests/${selectedRequest._id}`, {
                students: payloadStudents
            });
            const updated = res.data.request;
            setSelectedRequest(prev => ({ ...prev, ...updated }));
            setRequests(list => list.map(r => (r._id === updated._id ? { ...r, ...updated } : r)));
            setIsEditingRequest(false);
            setBulkEditStudents([]);
            setSuccessMessage('Bulk request updated successfully.');
            setTimeout(() => setSuccessMessage(''), 3000);
        } catch (err) {
            const data = err.response?.data;
            const warningText = Array.isArray(data?.warnings) && data.warnings.length ? data.warnings.join(' ') : '';
            setErrorMessage(warningText || data?.message || 'Failed to update bulk request.');
            setTimeout(() => setErrorMessage(''), 8000);
        } finally { setEditSaveBusy(false); }
    };

    const saveRequestRemarks = async () => {
        if (!selectedRequest) return;
        setRemarksSaveBusy(true);
        setErrorMessage('');
        try {
            const nextRemarks = String(remarksDraft || '').trim();
            const res = await api.put(`/overall-concessions/requests/${selectedRequest._id}/remarks`, {
                remarks: nextRemarks
            });

            const updatedRemarks = res.data?.remarks ?? nextRemarks;

            setSelectedRequest(prev => prev ? { ...prev, remarks: updatedRemarks } : null);
            setRequests(prev => prev.map(r => r._id === selectedRequest._id ? { ...r, remarks: updatedRemarks } : r));
            setSuccessMessage('Remarks updated successfully.');
            setTimeout(() => setSuccessMessage(''), 3000);
            setIsEditingRemarks(false);
        } catch (err) {
            setErrorMessage(err.response?.data?.message || 'Failed to update remarks.');
        } finally {
            setRemarksSaveBusy(false);
        }
    };

    const handleReqCollegeChange = (e) => {
        const college = e.target.value;
        setReqFilters({ ...reqFilters, college, course: '', branch: '' });
        setReqCourses(college ? Object.keys(metadata[college] || {}) : []);
        setReqBranches([]);
    };

    const handleReqCourseChange = (e) => {
        const course = e.target.value;
        setReqFilters({ ...reqFilters, course, branch: '' });
        if (course && reqFilters.college) {
            setReqBranches(metadata[reqFilters.college][course]?.branches || []);
        } else {
            setReqBranches([]);
        }
    };

    // also load pending set on mount for badge in Add/Manage tab
    useEffect(() => {
        if (!canRequests) return;
        api.get('/overall-concessions/requests', { params: { status: 'PENDING' } })
            .then(res => setPendingAdmSet(extractPendingAdmissions(res.data)))
            .catch(() => {});
    }, [canRequests]);

    // ── access denied screen ─────────────────────────────────────────────
    if (!hasPageAccess) {
        return (
            <div className="flex h-screen font-sans overflow-hidden" style={{ backgroundColor: 'var(--background)', color: 'var(--text-primary)' }}>
                <Sidebar />
                <div className="flex-1 flex items-center justify-center p-6">
                    <div className="bg-white p-8 rounded-3xl shadow-xl border border-red-100 max-w-md w-full text-center">
                        <div className="w-20 h-20 bg-red-50 rounded-full flex items-center justify-center mx-auto mb-6">
                            <ShieldAlert size={40} className="text-red-500" />
                        </div>
                        <h2 className="text-2xl font-black text-slate-800 mb-2">Access Denied</h2>
                        <p className="text-slate-500 font-medium leading-relaxed">
                            You don't have the required permissions to view or manage Overall Concessions.
                        </p>
                        <button onClick={() => window.history.back()}
                            className="mt-8 w-full py-3 px-6 bg-slate-800 text-white font-bold rounded-2xl hover:bg-slate-900 transition-all shadow-lg cursor-pointer">
                            Go Back
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    // ── filter cascade ───────────────────────────────────────────────────
    const handleCollegeChange = (e) => {
        const college = e.target.value;
        setFilters({ ...filters, college, course: '', branch: '' });
        setCourses(college ? Object.keys(metadata[college] || {}) : []);
        setBranches([]);
    };
    const handleCourseChange = (e) => {
        const course = e.target.value;
        setFilters({ ...filters, course, branch: '' });
        if (course && filters.college) setBranches(metadata[filters.college][course]?.branches || []);
        else setBranches([]);
    };

    // ── fetch students ───────────────────────────────────────────────────
    const fetchStudents = async () => {
        const hasFilters = filters.college && filters.course && filters.batch;
        if (!hasFilters && !searchTerm.trim()) {
            alert('Please select all filters or enter a search query.');
            return;
        }
        setLoading(true); setHasSearched(true); setSelectedStudent(null); setStudentRequests([]);
        try {
            const courseId = filters.college && filters.course
                ? metadata[filters.college]?.[filters.course]?.course_id
                : undefined;
            const collegeId = filters.college && filters.course
                ? metadata[filters.college]?.[filters.course]?.college_id
                : (filters.college ? metadata[filters.college]?.[Object.keys(metadata[filters.college] || {})[0]]?.college_id : undefined);

            const res = await api.get('/overall-concessions', {
                params: {
                    ...filters,
                    collegeId: collegeId || undefined,
                    courseId: courseId || undefined,
                    search: searchTerm
                }
            });
            setStudents(res.data);
        } catch { alert('Failed to load students.'); }
        finally { setLoading(false); }
    };

    // ── bulk load helpers ────────────────────────────────────────────────
    const handleBulkLoad = async () => {
        if (!filters.college || !filters.course || !filters.branch || !filters.batch || !bulkQuotaFilter) {
            setBulkError('Please select all filters (College, Course, Branch, Batch, Quota).');
            return;
        }
        if (bulkSelectedHeads.length === 0) {
            setBulkError('Please select at least one fee head column.');
            return;
        }
        setBulkError(''); setBulkSuccess(''); setBulkLoaded(false);
        setLoading(true);
        try {
            const courseId = filters.college && filters.course
                ? metadata[filters.college]?.[filters.course]?.course_id
                : undefined;
            const collegeId = filters.college && filters.course
                ? metadata[filters.college]?.[filters.course]?.college_id
                : (filters.college ? metadata[filters.college]?.[Object.keys(metadata[filters.college] || {})[0]]?.college_id : undefined);

            const res = await api.get('/overall-concessions', {
                params: {
                    ...filters,
                    collegeId: collegeId || undefined,
                    courseId: courseId || undefined
                }
            });
            // Apply quota filter client-side (stud_type match, case-insensitive)
            const allStudents = res.data || [];
            const loadedStudents = bulkQuotaFilter
                ? allStudents.filter(s => String(s.stud_type || '').trim().toUpperCase() === bulkQuotaFilter.trim().toUpperCase())
                : allStudents;
            setBulkStudents(loadedStudents);

            const amounts = {};
            const types = {};
            const remarks = {};
            const approvedSet = new Set();
            const selectedIds = new Set(bulkSelectedHeads);
            loadedStudents.forEach(s => {
                (s.revisedFees || []).forEach(rf => {
                    if (selectedIds.has(rf.feeHeadId)) {
                        const key = `${s.admission_number}_${rf.studentYear}_${rf.feeHeadId}`;
                        amounts[key] = String(rf.amount ?? rf.revisedAmount ?? '');
                        types[`${s.admission_number}_${rf.feeHeadId}`] = rf.concessionType || 'REVISED';
                        approvedSet.add(key);
                        if (rf.remarks) {
                            remarks[`${s.admission_number}_${rf.studentYear}`] = rf.remarks;
                        }
                    }
                });
            });
            setBulkAmounts(amounts);
            setBulkConcTypes(types);
            setBulkRemarks(remarks);
            setBulkInitialAmounts({ ...amounts });
            setBulkInitialTypes({ ...types });
            setBulkInitialRemarks({ ...remarks });
            setBulkApprovedCells(approvedSet);
            setBulkLoaded(true);
        } catch { setBulkError('Failed to load students.'); }
        finally { setLoading(false); }
    };

    const handleBulkAmountChange = (admNo, yr, fhId, value) => {
        setBulkAmounts(prev => {
            const next = { ...prev };
            const mode = bulkApplyMode[fhId] || 'single';
            const numYears = courseYears[filters.course] || 4;
            const setIfEditable = (targetAdm, targetYr) => {
                const k = `${targetAdm}_${targetYr}_${fhId}`;
                if (!bulkApprovedCells.has(k)) next[k] = value;
            };

            if (mode === 'year') {
                bulkStudents.forEach(s => {
                    setIfEditable(s.admission_number, yr);
                });
            } else if (mode === 'all') {
                bulkStudents.forEach(s => {
                    for (let y = 1; y <= numYears; y++) {
                        setIfEditable(s.admission_number, y);
                    }
                });
            } else if (mode === 'student') {
                for (let y = 1; y <= numYears; y++) {
                    setIfEditable(admNo, y);
                }
            } else {
                setIfEditable(admNo, yr);
            }
            return next;
        });
    };

    const handleBulkSaveAll = () => {
        setBulkError(''); setBulkSuccess('');
        const numYears = courseYears[filters.course] || 4;
        const studentsPayload = bulkStudents.map(s => {
            const concessions = [];
            for (let yr = 1; yr <= numYears; yr++) {
                bulkSelectedHeads.forEach(fhId => {
                    const key = `${s.admission_number}_${yr}_${fhId}`;
                    const typeKey = `${s.admission_number}_${fhId}`;
                    const remKey = `${s.admission_number}_${yr}`;

                    const val = bulkAmounts[key];
                    const initVal = bulkInitialAmounts[key];
                    const concType = bulkConcTypes[typeKey] || 'REVISED';
                    const initType = bulkInitialTypes[typeKey] || 'REVISED';
                    const rem = bulkRemarks[remKey] || '';
                    const initRem = bulkInitialRemarks[remKey] || '';

                    // Null/blank → skip (preserve existing, don't modify)
                    if (val === undefined || val === null || String(val).trim() === '') return;

                    const num = Number(val);
                    if (!Number.isFinite(num)) return;

                    // Zero + REVISED → include with amount=0 so backend resolves full demand as concession
                    // Zero + CONCESSION → skip (0 concession means no change)
                    if (num === 0 && concType !== 'REVISED') return;

                    const amountChanged = String(val).trim() !== String(initVal ?? '').trim();
                    const typeChanged = initVal !== undefined && concType !== initType;
                    const remarksChanged = initVal !== undefined && rem !== initRem;

                    // Only include entries that were actually edited since load
                    if (!amountChanged && !typeChanged && !remarksChanged) return;

                    const fh = feeHeads.find(h => h._id === fhId);
                    concessions.push({
                        feeHeadId: fhId,
                        feeHeadCode: fh?.code || '',
                        feeHeadName: fh?.name || fh?.code || '',
                        studentYear: yr,
                        semester: null,
                        amount: num,
                        previousAmount: initVal !== undefined && String(initVal).trim() !== '' ? Number(initVal) : null,
                        concessionType: concType,
                        remarks: rem
                    });
                });
            }
            return {
                admissionNumber: s.admission_number,
                pinNo: s.pin_no,
                studentName: s.student_name,
                college: s.college,
                course: s.course,
                branch: s.branch,
                batch: s.batch,
                category: s.stud_type || 'Regular',
                concessions
            };
        }).filter(s => s.concessions.length > 0);

        if (studentsPayload.length === 0) {
            setBulkError('No changes detected. Edit at least one student amount before submitting.');
            return;
        }

        setBulkConfirmPayload(studentsPayload);
    };

    const handleConfirmBulkSave = async () => {
        if (!bulkConfirmPayload || bulkConfirmPayload.length === 0) return;
        setBulkSaving(true); setBulkError(''); setBulkSuccess('');
        try {
            const payloadToSend = bulkConfirmPayload;
            const res = await api.post('/overall-concessions/bulk-multi', { students: payloadToSend });
            const d = res.data;
            setBulkConfirmPayload(null);

            // Sync initial snapshot with newly submitted values so unchanged rows aren't re-submitted
            const nextInitAmounts = { ...bulkInitialAmounts };
            const nextInitTypes = { ...bulkInitialTypes };
            const nextInitRemarks = { ...bulkInitialRemarks };
            payloadToSend.forEach(st => {
                (st.concessions || []).forEach(c => {
                    nextInitAmounts[`${st.admissionNumber}_${c.studentYear}_${c.feeHeadId}`] = String(c.amount);
                    nextInitTypes[`${st.admissionNumber}_${c.feeHeadId}`] = c.concessionType;
                    if (c.remarks) nextInitRemarks[`${st.admissionNumber}_${c.studentYear}`] = c.remarks;
                });
            });
            setBulkInitialAmounts(nextInitAmounts);
            setBulkInitialTypes(nextInitTypes);
            setBulkInitialRemarks(nextInitRemarks);

            if (d.isRequest) {
                setBulkSuccess(d.message || `Bulk concession request submitted for approval (${d.saved} of ${d.total} students).${d.errors?.length ? ` ${d.errors.length} errors.` : ''}`);
                setPendingAdmSet(prev => {
                    const next = new Set(prev);
                    payloadToSend.forEach(s => {
                        if (s.admissionNumber) next.add(s.admissionNumber);
                    });
                    return next;
                });
            } else {
                setBulkSuccess(`Saved ${d.saved} of ${d.total} students successfully.${d.errors?.length ? ` ${d.errors.length} errors.` : ''}`);
            }
            if (d.errors?.length) setBulkError(d.errors.map(e => `${e.admissionNumber}: ${e.message}`).join('; '));
        } catch (err) {
            setBulkError(err.response?.data?.message || 'Failed to save.');
        } finally { setBulkSaving(false); }
    };

    const fetchStudentRequests = useCallback(async (admissionNumber) => {
        if (!admissionNumber) {
            setStudentRequests([]);
            return;
        }
        setStudentRequestsLoading(true);
        try {
            const res = await api.get('/overall-concessions/requests', {
                params: { admissionNumber }
            });
            setStudentRequests(Array.isArray(res.data) ? res.data : []);
        } catch (err) {
            console.error('Error fetching student requests', err);
            setStudentRequests([]);
        } finally {
            setStudentRequestsLoading(false);
        }
    }, []);

    // ── select a student ─────────────────────────────────────────────────
    const handleSelectStudent = (student) => {
        markFormClean();
        setSelectedStudent(student);
        setSuccessMessage(''); setErrorMessage(''); setSelectedNewHead('');
        applyStudentConcessionsToForm(student);
        fetchStudentRequests(student?.admission_number);
    };

    const { approvedEntryKeys, approvedHeadIds } = useMemo(() => {
        const entryKeys = new Set();
        const headIds = new Set();
        if (!selectedStudent) return { approvedEntryKeys: entryKeys, approvedHeadIds: headIds };

        (selectedStudent.revisedFees || []).forEach(rf => {
            const fhId = resolveRevisedFeeHeadId(rf);
            const yr = Number(rf.studentYear);
            if (fhId && yr) {
                entryKeys.add(buildDraftKey(fhId, yr));
                headIds.add(normalizeFeeHeadId(fhId));
            }
        });

        (studentRequests || []).forEach(req => {
            if (req.status !== 'APPROVED') return;
            const entries = req.requestType === 'BULK'
                ? ((req.students || []).find(st => String(st.admissionNumber).trim() === String(selectedStudent.admission_number).trim())?.concessions || [])
                : (req.concessions || []);
            entries.forEach(c => {
                const fhId = resolveRevisedFeeHeadId(c);
                const yr = Number(c.studentYear);
                if (fhId && yr) {
                    entryKeys.add(buildDraftKey(fhId, yr));
                    headIds.add(normalizeFeeHeadId(fhId));
                }
            });
        });

        return { approvedEntryKeys: entryKeys, approvedHeadIds: headIds };
    }, [selectedStudent, studentRequests, resolveRevisedFeeHeadId]);

    // ── form interactions ────────────────────────────────────────────────
    const handleAddEditHead = () => {
        if (!selectedNewHead) return;
        const fhId = normalizeFeeHeadId(selectedNewHead);
        if (!activeEditHeads.includes(fhId)) {
            setActiveEditHeads([...activeEditHeads, fhId]);
            setConcessionTypes(prev => ({ ...prev, [fhId]: 'REVISED' }));
        }
        markFormDirty(); setSelectedNewHead('');
    };

    const handleConcessionTypeChange = (fhId, type) => {
        markFormDirty();
        setConcessionTypes(prev => ({ ...prev, [normalizeFeeHeadId(fhId)]: normalizeConcessionType(type) }));
    };

    const handleAmountChange = (feeHeadId, year, val) => {
        markFormDirty();
        setDraftAmounts({ ...draftAmounts, [buildDraftKey(feeHeadId, year)]: val });
    };

    const duration   = (selectedStudent?.course && courseYears[selectedStudent.course]) || 4;
    const isLateralStudent = ['LATER', 'LSPOT'].includes(String(selectedStudent?.stud_type || '').trim().toUpperCase());
    const yearsArray = Array.from({ length: duration }, (_, i) => i + 1).filter(yr => !(isLateralStudent && yr === 1));

    const buildConcessionsPayload = (heads, drafts, types) => {
        const payload = [];
        heads.forEach(fhId => {
            const fh    = feeHeads.find(h => normalizeFeeHeadId(h._id) === normalizeFeeHeadId(fhId));
            const fhCode = fh ? fh.code : '';
            const cType  = normalizeConcessionType(types[normalizeFeeHeadId(fhId)] || 'REVISED');
            yearsArray.forEach(yr => {
                const val = drafts[buildDraftKey(fhId, yr)];
                if (val !== undefined && val !== null && String(val).trim() !== '') {
                    payload.push({
                        feeHeadId: fhId,
                        feeHeadCode: fhCode,
                        studentYear: yr,
                        semester: null,
                        amount: Number(val),
                        concessionType: cType,
                        remarks: yearRemarks[yr] || ''
                    });
                }
            });
        });
        return payload;
    };

    // ── submit for approval (replaces direct bulk save) ──────────────────
    const handleSubmitForApproval = async () => {
        if (!selectedStudent) return;
        const payload = buildConcessionsPayload(activeEditHeads, draftAmounts, concessionTypes);
        if (payload.length === 0) {
            setErrorMessage('Add at least one fee component with an amount before submitting.');
            return;
        }
        setIsSaving(true); setSuccessMessage(''); setErrorMessage('');
        try {
            const res = await api.post('/overall-concessions/request', {
                admissionNumber: selectedStudent.admission_number,
                pinNo:           selectedStudent.pin_no,
                studentName:     selectedStudent.student_name,
                college:         selectedStudent.college,
                course:          selectedStudent.course,
                branch:          selectedStudent.branch,
                batch:           selectedStudent.batch,
                category:        selectedStudent.stud_type,
                concessions:     payload
            });
            if (res.data?.remarksOnly) {
                setSuccessMessage('Remarks updated directly on approved concession!');
            } else if (res.data?.approvedUpdated) {
                setSuccessMessage('Approved concession updated and transactions synced!');
                fetchStudents();
            } else {
                setSuccessMessage('Request submitted for approval successfully!');
                // update pending badge set only if an actual approval request was created
                setPendingAdmSet(prev => new Set([...prev, selectedStudent.admission_number]));
            }
            markFormClean();
            fetchStudentRequests(selectedStudent.admission_number);
            setTimeout(() => setSuccessMessage(''), 4000);
        } catch (err) {
            setErrorMessage(err.response?.data?.message || 'Failed to submit request.');
        } finally {
            setIsSaving(false);
        }
    };

    // ── remove a fee head (still calls bulk directly to restore standard) ─
    const handleRemoveEditHead = async (fhId) => {
        if (!selectedStudent) return;
        if (!window.confirm('Remove this fee component and restore its standard fee amounts?')) return;
        const normalizedId = normalizeFeeHeadId(fhId);
        const nextHeads    = activeEditHeads.filter(id => normalizeFeeHeadId(id) !== normalizedId);
        const updatedDrafts = { ...draftAmounts };
        Object.keys(updatedDrafts).forEach(k => { if (k.startsWith(`${normalizedId}_`)) delete updatedDrafts[k]; });
        const nextTypes = { ...concessionTypes }; delete nextTypes[normalizedId];
        setActiveEditHeads(nextHeads); setDraftAmounts(updatedDrafts); setConcessionTypes(nextTypes);
        setIsSaving(true); setSuccessMessage(''); setErrorMessage('');
        try {
            const res = await api.post('/overall-concessions/bulk', {
                admissionNumber: selectedStudent.admission_number,
                pinNo: selectedStudent.pin_no, studentName: selectedStudent.student_name,
                college: selectedStudent.college, course: selectedStudent.course,
                branch: selectedStudent.branch,  batch: selectedStudent.batch,
                category: selectedStudent.stud_type,
                concessions: buildConcessionsPayload(nextHeads, updatedDrafts, nextTypes)
            });
            const updated = { ...selectedStudent, revisedFees: res.data.revisedFees };
            setSelectedStudent(updated); markFormClean(); applyStudentConcessionsToForm(updated);
            setStudents(students.map(s => s.admission_number === selectedStudent.admission_number ? updated : s));
            setSuccessMessage('Fee component removed and standard fees restored.');
            setTimeout(() => setSuccessMessage(''), 3000);
        } catch (err) {
            setErrorMessage(err.response?.data?.message || 'Failed to remove fee component.');
            applyStudentConcessionsToForm(selectedStudent);
        } finally { setIsSaving(false); }
    };

    // ── approve a request ─────────────────────────────────────────────────
    const handleApprove = async (requestId) => {
        setApproveBusy(true);
        try {
            const snapshot = selectedRequest
                ? (selectedRequest.requestType === 'BULK'
                    ? {
                        studentName: `Bulk Request (${selectedRequest.students?.length || 0} Students)`,
                        admissionNumber: '',
                        pinNo: '',
                        college: selectedRequest.college,
                        course: selectedRequest.course,
                        branch: selectedRequest.branch,
                        batch: selectedRequest.batch,
                        entryCount: selectedRequest.totalEntries || (selectedRequest.students || []).reduce((acc, s) => acc + (s.concessions?.length || 0), 0),
                        bulkAdms: (selectedRequest.students || []).map(s => s.admissionNumber).filter(Boolean)
                    }
                    : {
                        studentName: selectedRequest.studentName,
                        admissionNumber: selectedRequest.admissionNumber,
                        pinNo: selectedRequest.pinNo,
                        college: selectedRequest.college,
                        course: selectedRequest.course,
                        branch: selectedRequest.branch,
                        batch: selectedRequest.batch,
                        entryCount: Array.isArray(selectedRequest.concessions) ? selectedRequest.concessions.length : 0
                    })
                : null;
            await api.put(`/overall-concessions/requests/${requestId}/approve`, {});
            closeRequestModal();
            setRequests(prev => prev.map(r => r._id === requestId ? { ...r, status: 'APPROVED' } : r));
            if (snapshot?.bulkAdms?.length) {
                setPendingAdmSet(prev => {
                    const next = new Set(prev);
                    snapshot.bulkAdms.forEach(a => next.delete(a));
                    return next;
                });
            } else if (snapshot?.admissionNumber) {
                setPendingAdmSet(prev => { const next = new Set(prev); next.delete(snapshot.admissionNumber); return next; });
            }
            setApproveSuccess(snapshot || { studentName: 'Student', admissionNumber: '', entryCount: 0 });
            fetchRequests(true);
        } catch (err) {
            const data = err.response?.data;
            const warningText = Array.isArray(data?.warnings) && data.warnings.length
                ? data.warnings.join(' ')
                : '';
            setErrorMessage(warningText || data?.message || 'Failed to approve request.');
            setTimeout(() => setErrorMessage(''), 8000);
        } finally { setApproveBusy(false); }
    };

    // ── reject a request ──────────────────────────────────────────────────
    const handleReject = async (requestId) => {
        if (!rejectReason.trim()) { alert('Please enter a rejection reason.'); return; }
        setRejectBusy(true);
        try {
            await api.put(`/overall-concessions/requests/${requestId}/reject`, { rejectionReason: rejectReason });
            closeRequestModal();
            await fetchRequests();
            api.get('/overall-concessions/requests', { params: { status: 'PENDING' } })
                .then(res => setPendingAdmSet(extractPendingAdmissions(res.data)))
                .catch(() => {});
            setSuccessMessage('Request rejected.');
            setTimeout(() => setSuccessMessage(''), 4000);
        } catch (err) {
            setErrorMessage(err.response?.data?.message || 'Failed to reject request.');
        } finally { setRejectBusy(false); }
    };

    // ════════════════════════════════════════════════════════════════════
    // RENDER
    // ════════════════════════════════════════════════════════════════════
    return (
        <div className="flex h-screen font-sans overflow-hidden" style={{ backgroundColor: 'var(--background)', color: 'var(--text-primary)' }}>
            <Sidebar />
            <div className="flex-1 flex flex-col h-full overflow-hidden">
                <main className="flex-1 overflow-y-auto p-6 scrollbar-thin">

                    {/* ── Header ── */}
                    <header className="mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
                        <div>
                            <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
                                <Award className="text-blue-600" size={26} /> Overall Concessions (Revised Fees)
                            </h1>
                            <p className="text-sm text-gray-500 mt-1">Set year-wise revised fee structures directly for specific students.</p>
                        </div>

                        {/* Tabs */}
                        <div className="flex bg-slate-200/80 p-1 rounded-xl border border-slate-300/40 shrink-0">
                            {canAdd && (
                            <button onClick={() => setActiveTab('add')}
                                className={`px-4 py-2 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer ${activeTab === 'add' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600 hover:text-slate-800'}`}>
                                <Plus size={14} /> Add / Manage
                            </button>
                            )}
                            {canView && (
                            <button onClick={() => setActiveTab('view')}
                                className={`px-4 py-2 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer ${activeTab === 'view' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600 hover:text-slate-800'}`}>
                                <Eye size={14} /> View Overview
                            </button>
                            )}
                            {canBulk && (
                            <button onClick={() => setActiveTab('bulk')}
                                className={`px-4 py-2 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer ${activeTab === 'bulk' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600 hover:text-slate-800'}`}>
                                <LayoutGrid size={14} /> Bulk Load
                            </button>
                            )}
                            {canRequests && (
                                <button onClick={() => setActiveTab('requests')}
                                    className={`px-4 py-2 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer ${activeTab === 'requests' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600 hover:text-slate-800'}`}>
                                    <Clock size={14} /> Requests
                                    {pendingAdmSet.size > 0 && (
                                        <span className="bg-amber-500 text-white text-[9px] font-black rounded-full px-1.5 py-0.5 leading-none">
                                            {pendingAdmSet.size}
                                        </span>
                                    )}
                                </button>
                            )}
                        </div>
                    </header>

                    {/* ── Filter Bar (shown on add + view tabs only) ── */}
                    {activeTab !== 'requests' && activeTab !== 'bulk' && (
                        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 mb-6">
                            <div className="flex flex-wrap lg:flex-nowrap items-end gap-3 w-full">
                                <div className="min-w-[130px] flex-1">
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">College</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={filters.college} onChange={handleCollegeChange}>
                                            <option value="">Select College</option>
                                            {colleges.map(c => <option key={c} value={c}>{c}</option>)}
                                        </select>
                                    </div>
                                <div className="min-w-[120px] flex-1">
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Course</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={filters.course} onChange={handleCourseChange} disabled={!filters.college}>
                                            <option value="">Select Course</option>
                                            {courses.map(c => <option key={c} value={c}>{c}</option>)}
                                        </select>
                                    </div>
                                <div className="min-w-[100px] flex-1">
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Batch</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={filters.batch} onChange={e => setFilters({ ...filters, batch: e.target.value })}>
                                            <option value="">Select Batch</option>
                                            {(isBulkBatchRestricted ? batches.filter(b => userAllowedBatches.includes(b)) : batches).map(b => <option key={b} value={b}>{b}</option>)}
                                        </select>
                                    </div>
                                <div className="min-w-[120px] flex-1">
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Branch</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={filters.branch} onChange={e => setFilters({ ...filters, branch: e.target.value })} disabled={!filters.course}>
                                        <option value="">All Branches</option>
                                            {branches.map(b => <option key={b} value={b}>{b}</option>)}
                                        </select>
                                    </div>
                                {activeTab === 'view' && (
                                    <div className="min-w-[110px] flex-1">
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Quota</label>
                                        <select
                                            className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={viewQuotaFilter}
                                            onChange={(e) => setViewQuotaFilter(e.target.value)}
                                        >
                                            <option value="">All Quotas</option>
                                            {(students.length > 0
                                                ? [...new Set(students.map(s => s.stud_type).filter(Boolean))].sort()
                                                : quotaOptions
                                            ).map(q => <option key={q} value={q}>{q}</option>)}
                                        </select>
                                    </div>
                                )}
                                {activeTab === 'view' && (
                                    <div className="min-w-[140px] flex-1 relative" ref={viewFeeHeadDropRef}>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                                            Fee Head {viewSelectedFeeHeads.length > 0 ? `(${viewSelectedFeeHeads.length})` : ''}
                                        </label>
                                        <button
                                            type="button"
                                            onClick={() => setViewFeeHeadDropOpen(prev => !prev)}
                                            className={`w-full bg-slate-50 border text-xs rounded-lg p-2.5 text-left flex justify-between items-center cursor-pointer transition shadow-xs ${
                                                viewSelectedFeeHeads.length > 0
                                                    ? 'border-blue-400 text-blue-700 font-bold bg-blue-50/30'
                                                    : 'border-slate-300 text-slate-800'
                                            }`}
                                        >
                                            <span className="truncate">
                                                {viewSelectedFeeHeads.length === 0
                                                    ? 'All Fee Heads'
                                                    : viewSelectedFeeHeads.length === 1
                                                    ? getFeeHeadName(viewSelectedFeeHeads[0])
                                                    : `${viewSelectedFeeHeads.length} Selected`}
                                            </span>
                                            <ChevronDown size={14} className={`transition transform ml-1 text-slate-500 shrink-0 ${viewFeeHeadDropOpen ? 'rotate-180' : ''}`} />
                                        </button>
                                        {viewFeeHeadDropOpen && renderFeeHeadDropdown('left')}
                                    </div>
                                )}
                                <div className="relative min-w-[180px] flex-1 lg:max-w-[220px]">
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Search</label>
                                    <div className="relative">
                                        <div className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
                                            <Search size={14} className="text-slate-400" />
                                        </div>
                                        <input type="text"
                                            className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full pl-9 p-2.5"
                                            placeholder="Name / Adm / Pin"
                                            value={searchTerm}
                                            onChange={e => setSearchTerm(e.target.value)}
                                            onKeyDown={e => e.key === 'Enter' && fetchStudents()} />
                                    </div>
                                    </div>
                                    <button onClick={fetchStudents} disabled={loading}
                                    className="text-white bg-blue-600 hover:bg-blue-700 font-bold rounded-lg text-xs px-5 py-2.5 transition flex items-center justify-center gap-2 whitespace-nowrap shadow-sm shrink-0">
                                        <Filter size={14} /> {loading ? 'Searching...' : 'Load Students'}
                                    </button>
                            </div>
                        </div>
                    )}

                    {/* ══════════════════════════════════════════════════
                        ADD / MANAGE TAB
                    ══════════════════════════════════════════════════ */}
                    {activeTab === 'add' && canAdd && (
                        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">

                            {/* Student Roster */}
                            <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden flex flex-col min-h-[500px]">
                                <div className="bg-slate-50 border-b border-slate-200 px-4 py-3">
                                    <h2 className="text-sm font-bold text-slate-800">Matching Students</h2>
                                </div>
                                <div className="overflow-y-auto flex-1 max-h-[600px] divide-y divide-slate-100">
                                    {loading ? (
                                        <RosterSkeleton />
                                    ) : students.length === 0 ? (
                                        <div className="text-center py-24 text-slate-400 p-6">
                                            {hasSearched ? 'No active regular students found matching criteria.' : 'Select filters and click Load Students.'}
                                        </div>
                                    ) : (
                                        students.map(s => {
                                            const isSelected = selectedStudent?.admission_number === s.admission_number;
                                            const hasPending  = pendingAdmSet.has(s.admission_number);
                                            return (
                                                <div key={s.admission_number} onClick={() => handleSelectStudent(s)}
                                                    className={`p-4 hover:bg-blue-50/50 cursor-pointer transition-all duration-150 flex items-start gap-3 ${isSelected ? 'bg-blue-50 border-l-4 border-blue-600 pl-3' : ''}`}>
                                                    <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 font-bold shrink-0">
                                                        {s.student_name.charAt(0).toUpperCase()}
                                                    </div>
                                                    <div className="flex-1 min-w-0">
                                                        <div className="font-bold text-slate-900 text-sm truncate">{s.student_name}</div>
                                                        <div className="text-xs text-slate-500 flex flex-wrap gap-x-2 mt-0.5">
                                                            <span>Pin: <b>{s.pin_no}</b></span>
                                                            <span>•</span>
                                                            <span>Adm: {s.admission_number}</span>
                                                        </div>
                                                        <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                                                            <span className="bg-blue-50 text-blue-700 border border-blue-100 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase">{s.course}</span>
                                                            <span className="bg-slate-50 text-slate-600 border border-slate-200 rounded px-1.5 py-0.5 text-[10px] font-semibold truncate max-w-[100px]">{s.branch}</span>
                                                            {s.revisedFees?.length > 0 && (
                                                                <span className="bg-emerald-50 text-emerald-700 border border-emerald-100 rounded px-1.5 py-0.5 text-[10px] font-extrabold">{s.revisedFees.length} Revised</span>
                                                            )}
                                                            {hasPending && (
                                                                <span className="bg-amber-50 text-amber-700 border border-amber-200 rounded px-1.5 py-0.5 text-[10px] font-extrabold flex items-center gap-0.5">
                                                                    <Clock size={9} /> Pending
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })
                                    )}
                                </div>
                            </div>

                            {/* Right panel: concession editor */}
                            <div className="lg:col-span-3 space-y-6">
                                {selectedStudent ? (
                                    <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-6 animate-fadeIn">

                                        {/* Student card */}
                                        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-slate-50 border border-slate-200 rounded-xl p-4">
                                            <div className="flex items-center gap-3">
                                                <div className="w-10 h-10 bg-blue-600 rounded-lg flex items-center justify-center text-white shadow-sm">
                                                    <User size={20} />
                                                </div>
                                                <div>
                                                    <h2 className="text-lg font-bold text-slate-900">{selectedStudent.student_name}</h2>
                                                    <p className="text-xs text-slate-500">
                                                        PIN: <span className="font-semibold text-slate-700 mr-2">{selectedStudent.pin_no}</span>
                                                        Adm No: <span className="font-semibold text-slate-700">{selectedStudent.admission_number}</span>
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="flex flex-wrap gap-2 text-xs">
                                                <span className="bg-slate-200 text-slate-800 px-2 py-1 rounded font-bold uppercase">{selectedStudent.batch} Batch</span>
                                                <span className="bg-blue-100 text-blue-800 px-2 py-1 rounded font-bold uppercase">{selectedStudent.course}</span>
                                                <span className="bg-purple-100 text-purple-800 px-2 py-1 rounded font-bold uppercase">
                                                    Quota: {selectedStudent.stud_type || '—'}
                                                </span>
                                            </div>
                                        </div>

                                        {/* Alerts */}
                                        {successMessage && (
                                            <div className="p-3 bg-emerald-50 text-emerald-700 rounded-lg border border-emerald-200 flex items-center gap-2 text-sm font-semibold">
                                                <Check size={16} /> {successMessage}
                                            </div>
                                        )}
                                        {errorMessage && (
                                            <div className="p-3 bg-rose-50 text-rose-700 rounded-lg border border-rose-200 flex items-center gap-2 text-sm font-semibold">
                                                <ShieldAlert size={16} /> {errorMessage}
                                            </div>
                                        )}

                                        {/* Fee component editor */}
                                        <div className="border-t border-slate-100 pt-6 space-y-6">
                                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                                <h3 className="text-sm font-bold text-slate-800">Set Revised Fee (Concession)</h3>
                                                <div className="flex items-center gap-2 text-xs">
                                                    <select className="border border-slate-300 rounded-lg p-2 bg-slate-50 focus:ring-blue-500 focus:border-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
                                                        value={selectedNewHead} onChange={e => setSelectedNewHead(e.target.value)} disabled={!canAddWrite}>
                                                        <option value="">Select Fee Component to Add...</option>
                                                        {feeHeads.filter(fh => !activeEditHeads.includes(normalizeFeeHeadId(fh._id))).map(fh => (
                                                            <option key={fh._id} value={normalizeFeeHeadId(fh._id)}>{fh.name} ({fh.code || 'N/A'})</option>
                                                        ))}
                                                    </select>
                                                    <button type="button" onClick={handleAddEditHead} disabled={!selectedNewHead || !canAddWrite}
                                                        className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-3 py-2 rounded-lg transition disabled:opacity-50 flex items-center gap-1 shadow-sm shrink-0">
                                                        <Plus size={14} /> Add Component
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="space-y-4">
                                                {activeEditHeads.length === 0 ? (
                                                    <div className="text-center py-12 border-2 border-dashed border-slate-200 rounded-xl text-slate-400 text-xs italic bg-white">
                                                        No fee components added yet. Select a component above and click "Add Component".
                                                    </div>
                                                ) : (
                                                    <div className="border border-slate-200 rounded-xl overflow-hidden shadow-sm bg-white">
                                                        <div className="overflow-x-auto w-full rounded-b-xl">
                                                            <table className="w-full text-xs text-left border-collapse table-fixed">
                                                                <colgroup>
                                                                    <col className="w-[168px]" /><col className="w-[118px]" />
                                                                    {yearsArray.map(yr => <col key={yr} />)}
                                                                    <col className="w-12" />
                                                                </colgroup>
                                                                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 font-semibold text-[10px] uppercase">
                                                                    <tr>
                                                                        <th className="px-3 py-3 text-left">Fee Component</th>
                                                                        <th className="px-2 py-3 text-center">Type</th>
                                                                        {yearsArray.map(yr => <th key={yr} className="px-2 py-3 text-center">{getYearSuffix(yr)} Year (₹)</th>)}
                                                                        <th className="px-2 py-3 text-center">Action</th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody className="divide-y divide-slate-100 text-slate-700">
                                                                    {activeEditHeads.map(fhId => {
                                                                        const matchingFee = selectedStudent?.revisedFees?.find(rf => resolveRevisedFeeHeadId(rf) === normalizeFeeHeadId(fhId));
                                                                        const headCode = matchingFee ? matchingFee.feeHeadCode : '';
                                                                        const headName = getFeeHeadName(fhId, headCode);
                                                                        const rowType  = getRowConcessionType(fhId);
                                                                        const isHeadApproved = approvedHeadIds.has(normalizeFeeHeadId(fhId));
                                                                        return (
                                                                            <tr key={fhId} className="hover:bg-slate-50/20">
                                                                                <td className="px-3 py-3 font-bold text-slate-900 whitespace-nowrap">
                                                                                    {headName}
                                                                                    {isHeadApproved && (
                                                                                        <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold uppercase align-middle">
                                                                                            Approved
                                                                                        </span>
                                                                                    )}
                                                                                </td>
                                                                                <td className="px-2 py-3">
                                                                                    <div className="flex justify-center">
                                                                                        <select value={rowType} onChange={e => handleConcessionTypeChange(fhId, e.target.value)}
                                                                                            disabled={isHeadApproved || !canAddWrite}
                                                                                            title={isHeadApproved ? 'Approved fee component type cannot be changed' : (!canAddWrite ? 'Read-only access' : '')}
                                                                                            className={`w-[112px] border rounded-lg p-1.5 text-xs font-semibold ${(isHeadApproved || !canAddWrite) ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed' : 'bg-slate-50 border-slate-300'}`}>
                                                                                            <option value="REVISED">Revised Fee</option>
                                                                                            <option value="CONCESSION">Concession</option>
                                                                                        </select>
                                                                                    </div>
                                                                                </td>
                                                                                {yearsArray.map(yr => {
                                                                                    const isCellApproved = approvedEntryKeys.has(buildDraftKey(fhId, yr));
                                                                                    return (
                                                                                        <td key={yr} className="px-2 py-3 text-center">
                                                                                            <div className="relative w-full max-w-[120px] mx-auto">
                                                                                                <span className="absolute left-2.5 top-2 text-slate-400 font-medium">₹</span>
                                                                                                <input type="number" placeholder={rowType === 'CONCESSION' ? 'Deduction' : 'Revised fee'}
                                                                                                    value={draftAmounts[buildDraftKey(fhId, yr)] || ''}
                                                                                                    onChange={e => handleAmountChange(fhId, yr, e.target.value)}
                                                                                                    onWheel={e => e.target.blur()}
                                                                                                    disabled={isCellApproved || !canAddWrite}
                                                                                                    title={isCellApproved ? 'Approved amount cannot be edited' : (!canAddWrite ? 'Read-only access' : '')}
                                                                                                    className={`w-full border pl-6 pr-2 py-1.5 rounded-lg text-xs font-semibold ${(isCellApproved || !canAddWrite) ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed' : 'border-slate-300 text-slate-800 focus:ring-1 focus:ring-blue-500'}`} />
                                                                                            </div>
                                                                                        </td>
                                                                                    );
                                                                                })}
                                                                                <td className="px-2 py-3 text-center">
                                                                                    <button type="button" onClick={() => handleRemoveEditHead(fhId)} disabled={isSaving || isHeadApproved || !canAddWrite}
                                                                                        className="text-rose-600 hover:bg-rose-50 p-2 rounded-lg transition disabled:opacity-40 disabled:cursor-not-allowed"
                                                                                        title={isHeadApproved ? 'Approved component cannot be removed' : (!canAddWrite ? 'Read-only access' : 'Remove component')}>
                                                                                        <Trash2 size={14} />
                                                                                    </button>
                                                                                </td>
                                                                            </tr>
                                                                        );
                                                                    })}
                                                                </tbody>
                                                            </table>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>

                                            {/* Year-wise Remarks */}
                                            {activeEditHeads.length > 0 && (
                                                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mt-4 mb-4 space-y-3">
                                                    <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Year-wise Remarks</h4>
                                                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                                        {yearsArray.map(yr => (
                                                            <div key={yr}>
                                                                <label className="text-[10px] font-bold text-slate-500 block mb-1">
                                                                    {getYearSuffix(yr)} Year Remarks
                                                                </label>
                                                                <input
                                                                    type="text"
                                                                    placeholder="e.g. Sports concession"
                                                                    disabled={!canAddWrite}
                                                                    value={yearRemarks[yr] || ''}
                                                                    onChange={e => {
                                                                        markFormDirty();
                                                                        setYearRemarks({ ...yearRemarks, [yr]: e.target.value });
                                                                    }}
                                                                    className="w-full border border-slate-300 rounded-lg p-2 text-xs text-slate-800 bg-white focus:ring-1 focus:ring-blue-500 outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                                                                />
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}

                                            {/* Submit for Approval button */}
                                            {canAddWrite && (activeEditHeads.length > 0 || isFormDirty) && (
                                                <div className="flex justify-end pt-4 border-t border-slate-100">
                                                    <button type="button" onClick={handleSubmitForApproval} disabled={isSaving}
                                                        className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-6 py-2.5 rounded-lg transition-all shadow-md flex items-center justify-center gap-2 text-xs">
                                                        <Send size={14} />
                                                        {isSaving ? 'Submitting...' : 'Submit for Approval'}
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        {/* Existing Revised / Concession Requests for Selected Student */}
                                        <div className="border-t border-slate-100 pt-5 space-y-3">
                                            <div className="flex items-center justify-between gap-2">
                                                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                                                    <Clock size={15} className="text-blue-600" />
                                                    Student&apos;s Concession / Revised Fee Requests
                                                    {studentRequests.length > 0 && (
                                                        <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                                            {studentRequests.length}
                                                        </span>
                                                    )}
                                                </h3>
                                            </div>

                                            {studentRequestsLoading ? (
                                                <div className="p-4 border border-slate-200 rounded-xl bg-slate-50 text-xs text-slate-500 italic">
                                                    Loading student&apos;s concession requests...
                                                </div>
                                            ) : studentRequests.length === 0 ? (
                                                <div className="p-3 border border-slate-200 rounded-xl bg-slate-50/60 text-xs text-slate-500 italic">
                                                    No concession or revised fee requests found for this student.
                                                </div>
                                            ) : (
                                                <div className="space-y-3">
                                                    {studentRequests.map(req => {
                                                        const entries = req.requestType === 'BULK'
                                                            ? ((req.students || []).find(st => String(st.admissionNumber).trim() === String(selectedStudent.admission_number).trim())?.concessions || [])
                                                            : (req.concessions || []);
                                                        const reqYears = [...new Set(entries.map(c => Number(c.studentYear)).filter(Boolean))].sort((a, b) => a - b);
                                                        const byHead = {};
                                                        entries.forEach(c => {
                                                            const resolved = resolveFeeHeadDisplay(c);
                                                            const key = resolved.code || resolved.feeHeadId || 'unknown';
                                                            if (!byHead[key]) {
                                                                byHead[key] = {
                                                                    name: resolved.name,
                                                                    code: resolved.code,
                                                                    concessionType: normalizeConcessionType(c.concessionType),
                                                                    years: {},
                                                                    yearRemarks: {}
                                                                };
                                                            }
                                                            const yr = Number(c.studentYear);
                                                            if (yr) {
                                                                byHead[key].years[yr] = c.amount ?? c.revisedAmount ?? 0;
                                                                if (c.remarks) byHead[key].yearRemarks[yr] = c.remarks;
                                                            }
                                                        });
                                                        return (
                                                            <div key={req._id} className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/40">
                                                                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                                                                    <div className="flex items-center gap-2 flex-wrap">
                                                                        <StatusBadge status={req.status} />
                                                                        {req.requestType === 'BULK' && (
                                                                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 uppercase">Bulk</span>
                                                                        )}
                                                                        <span className="text-[11px] text-slate-600">
                                                                            Requested by <b className="text-slate-800">{req.requestedByName || req.requestedBy}</b>
                                                                            {req.createdAt ? ` on ${new Date(req.createdAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })}` : ''}
                                                                        </span>
                                                                    </div>
                                                                    <div className="flex items-center gap-3 flex-wrap">
                                                                        {(req.approvedByName || req.approvedBy) && (req.status === 'APPROVED' || req.status === 'REJECTED') && (
                                                                            <span className="text-[11px] text-slate-500">
                                                                                {req.status === 'APPROVED' ? 'Approved' : 'Rejected'} by <b className="text-slate-700">{req.approvedByName || req.approvedBy}</b>
                                                                                {req.concessionGivenBy ? ` (Given by: ${req.concessionGivenBy})` : ''}
                                                                            </span>
                                                                        )}
                                                                        {((req.status === 'PENDING' && canRequestsWrite) || (req.status === 'APPROVED' && canEditApprovedRequest)) && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => {
                                                                                    openRequestModal(req, 'view');
                                                                                    setEditRows(buildEditRowsFromRequest(req));
                                                                                    setEditNewHeadId('');
                                                                                    setIsEditingRequest(true);
                                                                                }}
                                                                                className="px-2.5 py-1 text-[11px] font-bold text-blue-600 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition inline-flex items-center gap-1"
                                                                            >
                                                                                <Pencil size={11} /> Edit
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                                {req.remarks && (
                                                                    <div className="px-4 py-1.5 text-[11px] text-slate-600 bg-white border-b border-slate-100">
                                                                        <span className="font-bold text-slate-700">Remarks:</span> {req.remarks}
                                                                    </div>
                                                                )}
                                                                {req.status === 'REJECTED' && req.rejectionReason && (
                                                                    <div className="px-4 py-1.5 text-[11px] text-rose-700 bg-rose-50/70 border-b border-rose-100">
                                                                        <span className="font-bold">Rejection Reason:</span> {req.rejectionReason}
                                                                    </div>
                                                                )}
                                                                {Object.keys(byHead).length > 0 && (
                                                                    <div className="overflow-x-auto bg-white">
                                                                        <table className="w-full text-xs">
                                                                            <thead>
                                                                                <tr className="bg-slate-50/70 text-slate-500 text-[10px] uppercase border-b border-slate-100">
                                                                                    <th className="px-3 py-2 text-left">Fee Component</th>
                                                                                    <th className="px-3 py-2 text-center">Type</th>
                                                                                    {reqYears.map(yr => (
                                                                                        <th key={yr} className="px-3 py-2 text-right">{getYearSuffix(yr)} Yr (₹)</th>
                                                                                    ))}
                                                                                </tr>
                                                                            </thead>
                                                                            <tbody className="divide-y divide-slate-100">
                                                                                {Object.entries(byHead).map(([key, row]) => (
                                                                                    <tr key={`${req._id}_${key}`}>
                                                                                        <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">
                                                                                            {row.name}{row.code ? ` (${row.code})` : ''}
                                                                                        </td>
                                                                                        <td className="px-3 py-2 text-center">
                                                                                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${row.concessionType === 'CONCESSION' ? 'bg-amber-50 text-amber-700 border border-amber-100' : 'bg-emerald-50 text-emerald-700 border border-emerald-100'}`}>
                                                                                                {row.concessionType}
                                                                                            </span>
                                                                                        </td>
                                                                                        {reqYears.map(yr => (
                                                                                            <td key={yr} className="px-3 py-2 text-right font-bold text-slate-900">
                                                                                                {row.years[yr] !== undefined ? (
                                                                                                    <div>
                                                                                                        <div>₹{Number(row.years[yr]).toLocaleString('en-IN')}</div>
                                                                                                        {row.yearRemarks[yr] && (
                                                                                                            <div className="text-[10px] font-normal text-amber-700 italic mt-0.5">
                                                                                                                "{row.yearRemarks[yr]}"
                                                                                                            </div>
                                                                                                        )}
                                                                                                    </div>
                                                                                                ) : (
                                                                                                    <span className="text-slate-300 font-normal">—</span>
                                                                                                )}
                                                                                            </td>
                                                                                        ))}
                                                                                    </tr>
                                                                                ))}
                                                                            </tbody>
                                                                        </table>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                ) : (
                                    <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-12 text-center text-slate-400 min-h-[500px] flex flex-col items-center justify-center space-y-4">
                                        <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center border border-slate-100 shadow-inner">
                                            <User size={32} className="text-slate-300" />
                                        </div>
                                        <div>
                                            <h3 className="font-bold text-slate-700">No Student Selected</h3>
                                            <p className="text-xs mt-1 max-w-sm mx-auto">Select a student from the left panel to define revised fee components.</p>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* ══════════════════════════════════════════════════
                        VIEW OVERVIEW TAB
                    ══════════════════════════════════════════════════ */}
                    {activeTab === 'view' && canView && (() => {
                        const selectedYears = [...viewSelectedYears].sort((a, b) => a - b);
                        const hasYrFilter = selectedYears.length > 0;
                        const hasConcessionInSelectedHeads = (s) => studentHasRevisedInScope(s, selectedYears);

                        const quotaFilteredStudents = getViewQuotaFilteredStudents(students);
                        const revisedCount = quotaFilteredStudents.filter(hasConcessionInSelectedHeads).length;
                        const viewStudents = viewListMode === 'revised'
                            ? quotaFilteredStudents.filter(hasConcessionInSelectedHeads)
                            : quotaFilteredStudents;

                        const sortedViewStudents = [...viewStudents].sort((a, b) => {
                            if (!viewSortField) return 0;
                            let valA = a[viewSortField] || '';
                            let valB = b[viewSortField] || '';

                            // Pin numbers: ensure empty/dash pins sort to the end in ascending order
                            if (viewSortField === 'pin_no') {
                                const isInvalidA = !valA || valA === '-';
                                const isInvalidB = !valB || valB === '-';
                                if (isInvalidA && !isInvalidB) return viewSortDir === 'asc' ? 1 : -1;
                                if (!isInvalidA && isInvalidB) return viewSortDir === 'asc' ? -1 : 1;
                            }

                            if (typeof valA === 'string') {
                                return viewSortDir === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
                            }
                            return viewSortDir === 'asc' ? (valA > valB ? 1 : -1) : (valB > valA ? 1 : -1);
                        });

                        // Calculate global popularity of fee heads across loaded students (scoped to selectedYears when active)
                        const feeHeadPopularity = {};
                        const unionFeeHeads = [];
                        sortedViewStudents.forEach(s => {
                            (s.revisedFees || []).forEach(rf => {
                                if (hasYrFilter && !selectedYears.includes(Number(rf.studentYear))) return;
                                const fhId = resolveRevisedFeeHeadId(rf) || normalizeFeeHeadId(rf.feeHeadId);
                                if (fhId) {
                                    feeHeadPopularity[fhId] = (feeHeadPopularity[fhId] || 0) + 1;
                                    if (!unionFeeHeads.includes(fhId)) {
                                        unionFeeHeads.push(fhId);
                                    }
                                }
                            });
                            if (includeNormalFees) {
                                (s.standardFees || []).forEach(sf => {
                                    if (hasYrFilter && !selectedYears.includes(Number(sf.studentYear))) return;
                                    const fhId = normalizeFeeHeadId(sf.feeHeadId);
                                    if (fhId) {
                                        feeHeadPopularity[fhId] = (feeHeadPopularity[fhId] || 0) + 1;
                                        if (!unionFeeHeads.includes(fhId)) {
                                            unionFeeHeads.push(fhId);
                                        }
                                    }
                                });
                            }
                        });

                        unionFeeHeads.sort((a, b) => {
                            const nameA = getFeeHeadName(a);
                            const nameB = getFeeHeadName(b);
                            return nameA.localeCompare(nameB);
                        });

                        const displayedFeeHeads = viewSelectedFeeHeads.length > 0
                            ? unionFeeHeads.filter(fhId => viewSelectedFeeHeads.includes(fhId))
                            : unionFeeHeads;

                        return (
                        <>
                        <div className="bg-white border border-slate-200 rounded-xl shadow-sm animate-fadeIn">
                            <div className="bg-slate-50 border-b border-slate-200 rounded-t-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-3 flex-wrap">
                                    <h2 className="text-sm font-bold text-slate-800">Concessions Overview Roster</h2>
                                    <span className="text-xs text-slate-500 font-semibold">
                                        {quotaFilteredStudents.length} Students
                                        {viewQuotaFilter ? ` (${viewQuotaFilter} quota)` : ''}
                                        {students.length !== quotaFilteredStudents.length ? ` of ${students.length} loaded` : ' Loaded'}
                                    </span>
                                </div>

                                <div className="flex items-center gap-2.5 flex-wrap">
                                    <div className="relative" ref={viewYearDropRef}>
                                        <button
                                            type="button"
                                            onClick={() => setViewYearDropOpen(prev => !prev)}
                                            aria-label="Filter by academic year"
                                            title="Filter overview and report by academic year"
                                            className={`flex items-center justify-between gap-2 min-w-[125px] px-3 py-2 rounded-lg text-xs font-semibold border transition cursor-pointer shadow-xs ${
                                                selectedYears.length > 0
                                                    ? 'bg-blue-50 border-blue-300 text-blue-700 font-bold'
                                                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:text-slate-900'
                                            }`}
                                        >
                                            <span className="truncate">
                                                {selectedYears.length === 0
                                                    ? 'All Years'
                                                    : selectedYears.length === 1
                                                    ? `${getYearSuffix(selectedYears[0])} Year`
                                                    : `${selectedYears.map(yr => getYearSuffix(yr)).join(', ')} Yr`}
                                            </span>
                                            <ChevronDown size={14} className={`transition-transform text-slate-500 shrink-0 ${viewYearDropOpen ? 'rotate-180' : ''}`} />
                                        </button>
                                        {viewYearDropOpen && renderYearDropdown()}
                                    </div>

                                    {quotaFilteredStudents.length > 0 && (
                                        <div className="flex bg-slate-200/80 p-0.5 rounded-lg border border-slate-300/40">
                                            <button
                                                type="button"
                                                onClick={() => setViewListMode('all')}
                                                className={`px-3 py-1.5 rounded-md text-xs font-bold transition cursor-pointer ${
                                                    viewListMode === 'all'
                                                        ? 'bg-white text-blue-600 shadow-sm'
                                                        : 'text-slate-600 hover:text-slate-800'
                                                }`}
                                            >
                                                All <span className="ml-1 opacity-80">({quotaFilteredStudents.length})</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setViewListMode('revised')}
                                                className={`px-3 py-1.5 rounded-md text-xs font-bold transition cursor-pointer ${
                                                    viewListMode === 'revised'
                                                        ? 'bg-white text-emerald-600 shadow-sm'
                                                        : 'text-slate-600 hover:text-slate-800'
                                                }`}
                                            >
                                                Revised only <span className="ml-1 opacity-80">({revisedCount})</span>
                                            </button>
                                        </div>
                                    )}

                                    <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer select-none px-3 py-2 bg-white border border-slate-200 rounded-lg shadow-xs hover:border-slate-300 transition" title="Toggle normal fee structure heads in overview and downloads">
                                        <input
                                            type="checkbox"
                                            checked={includeNormalFees}
                                            onChange={(e) => setIncludeNormalFees(e.target.checked)}
                                            className="w-3.5 h-3.5 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
                                        />
                                        <span>Include Fee Structure</span>
                                    </label>

                                    <button
                                        type="button"
                                        onClick={() => {
                                            setDownloadScope(viewListMode);
                                            setDownloadModalOpen(true);
                                        }}
                                        disabled={loading || viewStudents.length === 0}
                                        className="flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold rounded-lg transition shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                                        title={viewStudents.length === 0 ? 'No students to download for this filter.' : `Download ${viewListMode === 'revised' ? 'revised-only' : 'all'} students`}
                                    >
                                        <Download size={14} />
                                        Download ({viewStudents.length})
                                    </button>
                                </div>
                            </div>

                            {viewSelectedFeeHeads.length > 0 && (
                                <div className="bg-blue-50/60 border-b border-blue-100 px-4 py-2 flex flex-wrap items-center gap-2 text-xs">
                                    <span className="text-[11px] font-bold text-blue-800 uppercase tracking-wider">Filtered Fee Heads:</span>
                                    {viewSelectedFeeHeads.map(fhId => (
                                        <span
                                            key={fhId}
                                            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-white text-blue-700 border border-blue-200 shadow-2xs"
                                        >
                                            {getFeeHeadName(fhId)}
                                            <button
                                                type="button"
                                                onClick={() => toggleViewFeeHead(fhId)}
                                                className="hover:text-rose-600 transition cursor-pointer ml-0.5"
                                                title="Remove fee head"
                                            >
                                                <X size={12} />
                                            </button>
                                        </span>
                                    ))}
                                    <button
                                        type="button"
                                        onClick={clearAllViewFeeHeads}
                                        className="text-[11px] text-blue-600 hover:text-rose-600 font-bold ml-1 cursor-pointer transition underline"
                                    >
                                        Clear all
                                    </button>
                                </div>
                            )}

                            <div className="overflow-x-auto w-full rounded-b-xl">
                                <table className="w-full text-xs text-left border-collapse min-w-[800px]">
                                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 font-semibold text-[10px] uppercase">
                                        <tr>
                                            <th className="p-4 w-3/12 select-none">
                                                <div className="flex flex-col gap-1">
                                                    <span>Student Info</span>
                                                    <div className="flex items-center gap-2 text-[9px] text-slate-400 font-bold uppercase tracking-wider mt-1">
                                                        <span>Sort:</span>
                                                        <button type="button"
                                                            onClick={() => {
                                                                const dir = (viewSortField === 'student_name' && viewSortDir === 'asc') ? 'desc' : 'asc';
                                                                setViewSortField('student_name');
                                                                setViewSortDir(dir);
                                                            }}
                                                            className={`hover:text-blue-600 transition flex items-center gap-0.5 cursor-pointer ${viewSortField === 'student_name' ? 'text-blue-600 font-black' : ''}`}>
                                                            Name {viewSortField === 'student_name' ? (viewSortDir === 'asc' ? '▲' : '▼') : ''}
                                                        </button>
                                                        <span>·</span>
                                                        <button type="button"
                                                            onClick={() => {
                                                                const dir = (viewSortField === 'admission_number' && viewSortDir === 'asc') ? 'desc' : 'asc';
                                                                setViewSortField('admission_number');
                                                                setViewSortDir(dir);
                                                            }}
                                                            className={`hover:text-blue-600 transition flex items-center gap-0.5 cursor-pointer ${viewSortField === 'admission_number' ? 'text-blue-600 font-black' : ''}`}>
                                                            Adm {viewSortField === 'admission_number' ? (viewSortDir === 'asc' ? '▲' : '▼') : ''}
                                                        </button>
                                                        <span>·</span>
                                                        <button type="button"
                                                            onClick={() => {
                                                                const dir = (viewSortField === 'pin_no' && viewSortDir === 'asc') ? 'desc' : 'asc';
                                                                setViewSortField('pin_no');
                                                                setViewSortDir(dir);
                                                            }}
                                                            className={`hover:text-blue-600 transition flex items-center gap-0.5 cursor-pointer ${viewSortField === 'pin_no' ? 'text-blue-600 font-black' : ''}`}>
                                                            PIN {viewSortField === 'pin_no' ? (viewSortDir === 'asc' ? '▲' : '▼') : ''}
                                                        </button>
                                                    </div>
                                                </div>
                                            </th>
                                            <th className="p-4 w-9/12">Revised Fees</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 text-slate-700">
                                        {loading ? (
                                            <ViewOverviewSkeleton />
                                        ) : students.length === 0 ? (
                                            <tr><td colSpan="2" className="text-center py-24 text-slate-400 p-6">
                                                {hasSearched ? 'No active regular students found matching criteria.' : 'Select filters and click Load Students.'}
                                            </td></tr>
                                        ) : quotaFilteredStudents.length === 0 ? (
                                            <tr><td colSpan="2" className="text-center py-24 text-slate-400 p-6">
                                                No students found for the selected quota filter.
                                            </td></tr>
                                        ) : sortedViewStudents.length === 0 ? (
                                            <tr><td colSpan="2" className="text-center py-24 text-slate-400 p-6">
                                                No students with revised fees in the current list.
                                            </td></tr>
                                        ) : (
                                            sortedViewStudents.map(s => {
                                                const byHead = {};
                                                const yearsSet = new Set();
                                                (s.revisedFees || []).forEach(rf => {
                                                    const fhId = resolveRevisedFeeHeadId(rf) || normalizeFeeHeadId(rf.feeHeadId);
                                                    if (!fhId) return;
                                                    const yr = Number(rf.studentYear);
                                                    if (hasYrFilter && !selectedYears.includes(yr)) return;
                                                    if (Number.isFinite(yr) && yr > 0) yearsSet.add(yr);
                                                    if (!byHead[fhId]) {
                                                        byHead[fhId] = {
                                                            name: getFeeHeadName(fhId, rf.feeHeadCode),
                                                            type: rf.concessionType || 'REVISED',
                                                            years: {}
                                                        };
                                                    }
                                                    byHead[fhId].years[yr] = {
                                                        amount: Number(rf.amount ?? rf.revisedAmount ?? 0),
                                                        type: rf.concessionType || 'REVISED',
                                                        id: rf.id,
                                                        remarks: rf.remarks || ''
                                                    };
                                                    byHead[fhId].type = rf.concessionType || byHead[fhId].type;
                                                });

                                                const standardByHead = {};
                                                if (includeNormalFees) {
                                                    (s.standardFees || []).forEach(sf => {
                                                        const fhId = normalizeFeeHeadId(sf.feeHeadId);
                                                        if (!fhId) return;
                                                        const yr = Number(sf.studentYear);
                                                        if (hasYrFilter && !selectedYears.includes(yr)) return;
                                                        if (Number.isFinite(yr) && yr > 0) yearsSet.add(yr);
                                                        if (!standardByHead[fhId]) standardByHead[fhId] = {};
                                                        standardByHead[fhId][yr] = Number(sf.amount ?? 0);
                                                    });
                                                }

                                                const years = [...yearsSet].sort((a, b) => a - b);
                                                const courseDur = getEffectiveCourseDuration(s.college, s.course, s.branch) || (years.length ? Math.max(...years) : 0);
                                                const allDisplayYears = courseDur > 0
                                                    ? Array.from({ length: courseDur }, (_, i) => i + 1)
                                                    : years;
                                                const displayYears = hasYrFilter ? selectedYears : allDisplayYears;
                                                const hasConcessions = studentHasRevisedInScope(s, selectedYears);
                                                const hasStandard = includeNormalFees && (s.standardFees || []).some(sf => {
                                                    if (hasYrFilter && !selectedYears.includes(Number(sf.studentYear))) return false;
                                                    const fhId = normalizeFeeHeadId(sf.feeHeadId);
                                                    return viewSelectedFeeHeads.length === 0 || viewSelectedFeeHeads.includes(fhId);
                                                });
                                                const hasYearMerit = hasYrFilter
                                                    ? (s.meritStatusRecords || s.merit_status || []).some(m => selectedYears.includes(Number(m.student_year)) && String(m.merit_status || '').trim() !== '')
                                                    : false;
                                                const hasAnyYearData = hasYrFilter
                                                    ? (studentHasRevisedInScope(s, []) || (includeNormalFees && (s.standardFees || []).some(sf => {
                                                        const fhId = normalizeFeeHeadId(sf.feeHeadId);
                                                        return viewSelectedFeeHeads.length === 0 || viewSelectedFeeHeads.includes(fhId);
                                                    })))
                                                    : false;
                                                const hasDisplayData = hasConcessions || hasStandard || hasYearMerit || hasAnyYearData;

                                                return (
                                                    <tr key={s.admission_number} className="hover:bg-slate-50/30 align-top">
                                                        <td className="p-4">
                                                            <div className="font-bold text-slate-900 text-sm">{s.student_name}</div>
                                                            <div className="text-slate-500 mt-0.5 font-medium">Pin: <span className="font-semibold text-slate-700">{s.pin_no}</span> | Quota: <span className="font-semibold text-slate-700">{s.stud_type || '—'}</span> | Adm: {s.admission_number}</div>
                                                        </td>
                                                        <td className="p-4">
                                                            {hasDisplayData ? (
                                                                <div className="overflow-x-auto">
                                                                    <table className="w-full text-[11px] border-collapse border border-slate-200 rounded-lg overflow-hidden table-fixed min-w-[600px]">
                                                                        <thead>
                                                                            <tr className="bg-slate-50 text-slate-500 text-[10px] uppercase">
                                                                                <th className="px-3 py-2 text-left font-bold border border-slate-200 w-[120px] min-w-[120px]">Academic Year</th>
                                                                                <th className="px-3 py-2 text-center font-bold border border-slate-200 w-[80px] min-w-[80px]">Merit</th>
                                                                                {displayedFeeHeads.map(fhId => (
                                                                                    <th key={fhId} className="px-3 py-2 text-center font-bold border border-slate-200 whitespace-nowrap w-[150px] min-w-[150px] truncate" title={getFeeHeadName(fhId)}>
                                                                                        {getFeeHeadName(fhId)}
                                                                                    </th>
                                                                                ))}
                                                                                <th className="px-3 py-2 text-left font-bold border border-slate-200 w-[200px] min-w-[200px]">Remarks</th>
                                                                            </tr>
                                                                        </thead>
                                                                        <tbody>
                                                                            {displayYears.map(yr => {
                                                                                // Get remarks for this year from concessions by looking at union fee heads
                                                                                const yrRemarks = displayedFeeHeads
                                                                                    .map(fhId => byHead[fhId]?.years?.[yr]?.remarks)
                                                                                    .filter(Boolean);
                                                                                const displayRemark = s.remarks || (yrRemarks.length > 0 ? yrRemarks[0] : '—');

                                                                                return (
                                                                                    <tr key={yr} className="bg-white">
                                                                                        <td className="px-3 py-2 font-semibold text-slate-800 border border-slate-200 whitespace-nowrap text-left w-[120px] min-w-[120px]">
                                                                                            {getYearSuffix(yr)} Year
                                                                                        </td>
                                                                                        <td className="px-3 py-2 text-center font-bold border border-slate-200 whitespace-nowrap w-[80px] min-w-[80px]">
                                                                                            {(() => {
                                                                                                const merits = s.meritStatusRecords || s.merit_status || [];
                                                                                                const yrMerit = merits.find(m => Number(m.student_year) === yr);
                                                                                                const val = yrMerit?.merit_status ? String(yrMerit.merit_status).trim().toLowerCase() : '';
                                                                                                if (val === 'yes') {
                                                                                                    return (
                                                                                                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                                                                                            YES
                                                                                                        </span>
                                                                                                    );
                                                                                                } else if (val === 'no') {
                                                                                                    return (
                                                                                                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                                                                                                            NO
                                                                                                        </span>
                                                                                                    );
                                                                                                }
                                                                                                return <span className="text-slate-300 font-normal">—</span>;
                                                                                            })()}
                                                                                        </td>
                                                                                        {displayedFeeHeads.map(fhId => {
                                                                                            const cell = byHead[fhId]?.years?.[yr];
                                                                                            const stdAmt = standardByHead[fhId]?.[yr];

                                                                                            const hasStd = includeNormalFees && Number.isFinite(stdAmt) && stdAmt > 0;
                                                                                            const hasConc = Boolean(cell);

                                                                                            // If student had normal structure and revised/concession also, display both in the same column
                                                                                            if (hasStd && hasConc) {
                                                                                                const isConc = cell.type === 'CONCESSION';
                                                                                                return (
                                                                                                    <td key={fhId} className={`px-3 py-2 text-center border border-slate-200 whitespace-nowrap w-[150px] min-w-[150px] ${isConc ? 'bg-amber-50/30' : 'bg-emerald-50/30'}`}>
                                                                                                        <div className="text-[10px] text-slate-500 font-medium leading-tight">
                                                                                                            <span className="text-[9px] text-slate-400 font-bold">Org: </span>₹{stdAmt.toLocaleString('en-IN')}
                                                                                                        </div>
                                                                                                        <div className={`text-[11px] font-bold leading-tight mt-0.5 ${isConc ? 'text-amber-700' : 'text-emerald-700'}`} title={cell.remarks || undefined}>
                                                                                                            {isConc ? '-' : ''}₹{Number(cell.amount).toLocaleString('en-IN')}
                                                                                                            <span className={`ml-1 px-1 py-0.5 rounded text-[8px] font-bold border ${isConc ? 'bg-amber-50 text-amber-600 border-amber-100' : 'bg-emerald-50 text-emerald-600 border-emerald-100'}`}>
                                                                                                                {isConc ? 'Conc.' : 'Rev.'}
                                                                                                            </span>
                                                                                                        </div>
                                                                                                    </td>
                                                                                                );
                                                                                            }

                                                                                            // If only revised or concession exists
                                                                                            if (hasConc) {
                                                                                                const isConc = cell.type === 'CONCESSION';
                                                                                                return (
                                                                                                    <td key={fhId} className={`px-3 py-2 text-center font-bold border border-slate-200 whitespace-nowrap w-[150px] min-w-[150px] ${isConc ? 'bg-amber-50/30' : 'bg-emerald-50/30'}`}>
                                                                                                        <span className={isConc ? 'text-amber-700' : 'text-emerald-700'} title={cell.remarks || undefined}>
                                                                                                            {isConc ? '-' : ''}₹{Number(cell.amount).toLocaleString('en-IN')}
                                                                                                            <span className={`ml-1 px-1 py-0.5 rounded text-[8px] font-bold border ${isConc ? 'bg-amber-50 text-amber-600 border-amber-100' : 'bg-emerald-50 text-emerald-600 border-emerald-100'}`}>
                                                                                                                {isConc ? 'Conc.' : 'Rev.'}
                                                                                                            </span>
                                                                                                        </span>
                                                                                                    </td>
                                                                                                );
                                                                                            }

                                                                                            // If only normal fee structure exists, display standard fee amount without tags
                                                                                            if (hasStd) {
                                                                                                return (
                                                                                                    <td key={fhId} className="px-3 py-2 text-center font-semibold text-slate-800 border border-slate-200 whitespace-nowrap w-[150px] min-w-[150px] bg-slate-50/40">
                                                                                                        <span>
                                                                                                            ₹{stdAmt.toLocaleString('en-IN')}
                                                                                                        </span>
                                                                                                    </td>
                                                                                                );
                                                                                            }

                                                                                            return (
                                                                                                <td key={fhId} className="px-3 py-2 text-center border border-slate-200 whitespace-nowrap w-[150px] min-w-[150px]">
                                                                                                    <span className="text-slate-300 font-normal">—</span>
                                                                                                </td>
                                                                                            );
                                                                                        })}
                                                                                        <td className="px-3 py-2 text-left text-slate-600 border border-slate-200 max-w-[200px] truncate w-[200px] min-w-[200px]" title={displayRemark}>
                                                                                            {displayRemark}
                                                                                        </td>
                                                                                    </tr>
                                                                                );
                                                                            })}
                                                                        </tbody>
                                                                    </table>
                                                                </div>
                                                            ) : (
                                                                <span className="text-slate-400 font-bold text-sm">—</span>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            })
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Download Options Modal */}
                        {downloadModalOpen && (
                            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-fadeIn"
                                onClick={() => setDownloadModalOpen(false)}>
                                <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-scaleIn flex flex-col"
                                    onClick={e => e.stopPropagation()}>
                                    {/* Modal Header */}
                                    <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
                                        <div className="flex items-center gap-2.5">
                                            <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600">
                                                <Download size={16} />
                                            </div>
                                            <div>
                                                <h3 className="text-sm font-bold text-slate-800">Export Concessions Roster</h3>
                                                <p className="text-[11px] text-slate-500 font-medium">Select a format to download the roster data</p>
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setDownloadModalOpen(false)}
                                            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition cursor-pointer"
                                        >
                                            <X size={16} />
                                        </button>
                                    </div>

                                    {/* Modal Body */}
                                    <div className="p-5 space-y-4">
                                        {/* Scope selector */}
                                        <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3">
                                            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-2">
                                                Data Scope to Download
                                            </label>
                                            <div className="grid grid-cols-2 gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => setDownloadScope('all')}
                                                    className={`px-3 py-2 rounded-lg text-xs font-bold border transition flex items-center justify-center gap-1.5 cursor-pointer ${
                                                        downloadScope === 'all'
                                                            ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                                                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                                                    }`}
                                                >
                                                    <span>All Students</span>
                                                    <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${downloadScope === 'all' ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-600'}`}>
                                                        {quotaFilteredStudents.length}
                                                    </span>
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setDownloadScope('revised')}
                                                    className={`px-3 py-2 rounded-lg text-xs font-bold border transition flex items-center justify-center gap-1.5 cursor-pointer ${
                                                        downloadScope === 'revised'
                                                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                                                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                                                    }`}
                                                >
                                                    <span>Revised only</span>
                                                    <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${downloadScope === 'revised' ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-600'}`}>
                                                        {revisedCount}
                                                    </span>
                                                </button>
                                            </div>
                                        </div>

                                        {/* Include Normal Fee Structure Option */}
                                        <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 flex items-center justify-between">
                                            <div className="pr-3">
                                                <label htmlFor="incNormalFeesModal" className="text-xs font-bold text-slate-800 cursor-pointer select-none">
                                                    Include Normal Fee Structure Heads
                                                </label>
                                                <p className="text-[11px] text-slate-500 font-medium">
                                                    Combined report with standard fee structure & concessions
                                                </p>
                                            </div>
                                            <label className="relative inline-flex items-center cursor-pointer shrink-0">
                                                <input
                                                    id="incNormalFeesModal"
                                                    type="checkbox"
                                                    checked={includeNormalFees}
                                                    onChange={(e) => setIncludeNormalFees(e.target.checked)}
                                                    className="sr-only peer"
                                                />
                                                <div className="w-9 h-5 bg-slate-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600"></div>
                                            </label>
                                        </div>

                                        {/* Format Cards - Just Icons with Name Below */}
                                        <div className="grid grid-cols-2 gap-4 pt-1">
                                            {/* Excel Option */}
                                            <button
                                                type="button"
                                                onClick={() => handleViewExcel(downloadScope)}
                                                disabled={viewExcelBusy || viewPrintBusy || (downloadScope === 'revised' ? revisedCount === 0 : quotaFilteredStudents.length === 0)}
                                                className="flex flex-col items-center justify-center p-5 rounded-2xl border-2 border-slate-200 hover:border-emerald-500 hover:bg-emerald-50/40 hover:shadow-md transition-all group cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed bg-white"
                                                title="Download Excel Sheet"
                                            >
                                                <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center group-hover:scale-110 transition-transform mb-2.5 shadow-xs">
                                                    {viewExcelBusy ? (
                                                        <span className="animate-spin h-6 w-6 border-2 border-emerald-600 border-t-transparent rounded-full"></span>
                                                    ) : (
                                                        <FileSpreadsheet size={30} />
                                                    )}
                                                </div>
                                                <span className="text-xs font-bold text-slate-800 group-hover:text-emerald-700 transition">
                                                    Excel (.xlsx)
                                                </span>
                                            </button>

                                            {/* PDF Option */}
                                            <button
                                                type="button"
                                                onClick={() => handleViewPrint(downloadScope)}
                                                disabled={viewExcelBusy || viewPrintBusy || (downloadScope === 'revised' ? revisedCount === 0 : quotaFilteredStudents.length === 0)}
                                                className="flex flex-col items-center justify-center p-5 rounded-2xl border-2 border-slate-200 hover:border-blue-500 hover:bg-blue-50/40 hover:shadow-md transition-all group cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed bg-white"
                                                title="Download / Print PDF"
                                            >
                                                <div className="w-14 h-14 rounded-2xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center group-hover:scale-110 transition-transform mb-2.5 shadow-xs">
                                                    {viewPrintBusy ? (
                                                        <span className="animate-spin h-6 w-6 border-2 border-blue-600 border-t-transparent rounded-full"></span>
                                                    ) : (
                                                        <FileText size={30} />
                                                    )}
                                                </div>
                                                <span className="text-xs font-bold text-slate-800 group-hover:text-blue-700 transition">
                                                    PDF (.pdf)
                                                </span>
                                            </button>
                                        </div>
                                    </div>

                                    {/* Modal Footer */}
                                    <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-end">
                                        <button
                                            type="button"
                                            onClick={() => setDownloadModalOpen(false)}
                                            className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-800 hover:bg-slate-200/60 rounded-lg transition cursor-pointer"
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}
                        </>
                        );
                    })()}

                    {/* ══════════════════════════════════════════════════
                        REQUESTS TAB (admin/superadmin only)
                    ══════════════════════════════════════════════════ */}
                    {activeTab === 'requests' && canRequests && (
                        <div className="space-y-4 animate-fadeIn">

                            {/* alerts inside requests tab */}
                            {successMessage && (
                                <div className="p-3 bg-emerald-50 text-emerald-700 rounded-lg border border-emerald-200 flex items-center gap-2 text-sm font-semibold">
                                    <Check size={16} /> {successMessage}
                                </div>
                            )}
                            {errorMessage && (
                                <div className="p-3 bg-rose-50 text-rose-700 rounded-lg border border-rose-200 flex items-center gap-2 text-sm font-semibold">
                                    <ShieldAlert size={16} /> {errorMessage}
                                </div>
                            )}

                            {/* Filters */}
                            <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 space-y-3">
                                <div className="flex flex-col lg:flex-row lg:items-end gap-3">
                                    <div className="flex-1 min-w-0">
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Search Student</label>
                                        <div className="relative">
                                            <input
                                                type="text"
                                                value={reqSearchTerm}
                                                onChange={e => setReqSearchTerm(e.target.value)}
                                                placeholder="Name, admission number, or pin..."
                                                className="w-full bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block pl-3 pr-10 py-2.5"
                                            />
                                            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 pointer-events-none">
                                                <Search size={14} />
                                            </span>
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 shrink-0 pb-0.5">
                                        {['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', ''].map(s => (
                                            <button key={s || 'ALL'} type="button" onClick={() => setReqStatusFilter(s)}
                                                className={`px-3 py-2 rounded-lg text-xs font-bold border transition ${reqStatusFilter === s ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-300 hover:border-blue-400'}`}>
                                                {s ? s.charAt(0) + s.slice(1).toLowerCase() : 'All'}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                                    <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">College</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={reqFilters.college} onChange={handleReqCollegeChange}>
                                            <option value="">All Colleges</option>
                                            {colleges.map(c => <option key={c} value={c}>{c}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Batch</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={reqFilters.batch} onChange={e => setReqFilters({ ...reqFilters, batch: e.target.value })}>
                                            <option value="">All Batches</option>
                                            {batches.map(b => <option key={b} value={b}>{b}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Course</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={reqFilters.course} onChange={handleReqCourseChange} disabled={!reqFilters.college}>
                                            <option value="">All Courses</option>
                                            {reqCourses.map(c => <option key={c} value={c}>{c}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Branch</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={reqFilters.branch} onChange={e => setReqFilters({ ...reqFilters, branch: e.target.value })} disabled={!reqFilters.course}>
                                            <option value="">All Branches</option>
                                            {reqBranches.map(b => <option key={b} value={b}>{b}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Quota</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={reqFilters.quota} onChange={e => setReqFilters({ ...reqFilters, quota: e.target.value })}>
                                            <option value="">All Quotas</option>
                                            {quotaOptions.map(q => <option key={q} value={q}>{q}</option>)}
                                        </select>
                                    </div>
                                </div>
                            </div>

                            {/* Requests list */}
                            {requestsLoading ? (
                                <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden animate-pulse">
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-xs">
                                            <thead>
                                                <tr className="bg-slate-50 text-slate-400 text-[10px] uppercase border-b border-slate-200">
                                                    <th className="px-4 py-3 text-left">College / Course</th>
                                                    <th className="px-4 py-3 text-left">Student</th>
                                                    <th className="px-4 py-3 text-left">Batch</th>
                                                    <th className="px-4 py-3 text-left">Quota</th>
                                                    <th className="px-4 py-3 text-left">Reference</th>
                                                    <th className="px-4 py-3 text-left">Requested By</th>
                                                    <th className="px-4 py-3 text-left">Approved By</th>
                                                    <th className="px-4 py-3 text-center">Entries</th>
                                                    <th className="px-4 py-3 text-center">Status</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100">
                                                {[1, 2, 3, 4, 5, 6].map(i => (
                                                    <tr key={i} className="bg-white">
                                                        <td className="px-4 py-3">
                                                            <div className="h-3.5 w-24 bg-slate-200 rounded mb-1"></div>
                                                            <div className="h-2.5 w-32 bg-slate-100 rounded"></div>
                                                        </td>
                                                        <td className="px-4 py-3">
                                                            <div className="h-3.5 w-28 bg-slate-200 rounded mb-1"></div>
                                                            <div className="h-2.5 w-20 bg-slate-100 rounded"></div>
                                                        </td>
                                                        <td className="px-4 py-3"><div className="h-3.5 w-16 bg-slate-200 rounded"></div></td>
                                                        <td className="px-4 py-3"><div className="h-4 w-12 bg-purple-100 rounded"></div></td>
                                                        <td className="px-4 py-3"><div className="h-3.5 w-20 bg-slate-100 rounded"></div></td>
                                                        <td className="px-4 py-3">
                                                            <div className="h-3.5 w-24 bg-slate-200 rounded mb-1"></div>
                                                            <div className="h-2.5 w-16 bg-slate-100 rounded"></div>
                                                        </td>
                                                        <td className="px-4 py-3"><div className="h-3.5 w-20 bg-slate-100 rounded"></div></td>
                                                        <td className="px-4 py-3 text-center"><div className="h-3.5 w-6 bg-slate-200 rounded mx-auto"></div></td>
                                                        <td className="px-4 py-3 text-center"><div className="h-5 w-16 bg-amber-100 rounded-full mx-auto"></div></td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            ) : filteredRequests.length === 0 ? (
                                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-slate-400">
                                    No requests found for the selected filters.
                                </div>
                            ) : (
                                <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-xs">
                                            <thead>
                                                <tr className="bg-slate-50 text-slate-500 text-[10px] uppercase border-b border-slate-200">
                                                    <th className="px-4 py-3 text-left">College / Course</th>
                                                    <th className="px-4 py-3 text-left">Student</th>
                                                    <th className="px-4 py-3 text-left">Batch</th>
                                                    <th className="px-4 py-3 text-left">Quota</th>
                                                    <th className="px-4 py-3 text-left">Reference</th>
                                                    <th className="px-4 py-3 text-left">Requested By</th>
                                                    <th className="px-4 py-3 text-left">Approved By</th>
                                                    <th className="px-4 py-3 text-center">Entries</th>
                                                    <th className="px-4 py-3 text-center">Status</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100">
                                                {paginatedRequests.map(req => (
                                                    <tr key={req._id}
                                                        onClick={() => openRequestModal(req)}
                                                        className="hover:bg-blue-50/50 cursor-pointer transition">
                                                        <td className="px-4 py-3 text-slate-700">
                                                            <div>{req.college}</div>
                                                            <div className="text-[10px] text-slate-500">{req.course} — {req.branch}</div>
                                                        </td>
                                                        <td className="px-4 py-3">
                                                            {req.requestType === 'BULK' ? (
                                                                <>
                                                                    <div className="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                                                                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 uppercase">
                                                                            Bulk
                                                                        </span>
                                                                        <span>{req.students?.length || 0} Students</span>
                                                                    </div>
                                                                    <div className="text-[10px] text-slate-500">Multi-student bulk request</div>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <div className="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                                                                        <span>{req.studentName}</span>
                                                                        {req.studentStatus && /cancel/i.test(req.studentStatus) && (
                                                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-50 text-rose-600 border border-rose-200">
                                                                                Cancelled
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                    <div className="text-[10px] text-slate-500">Adm: {req.admissionNumber}{req.pinNo ? ` · Pin: ${req.pinNo}` : ''}</div>
                                                                </>
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-3 font-semibold text-slate-800">{req.batch}</td>
                                                        <td className="px-4 py-3">
                                                            <span className="bg-purple-100 text-purple-800 px-2 py-0.5 rounded font-bold uppercase text-[10px]">
                                                                {req.studentQuota || '—'}
                                                            </span>
                                                        </td>
                                                        <td className="px-4 py-3 text-slate-700 font-medium">
                                                            {req.referenceName || <span className="text-slate-300">—</span>}
                                                        </td>
                                                        <td className="px-4 py-3 text-slate-700">
                                                            <div className="font-semibold text-slate-800">{req.requestedByName || req.requestedBy}</div>
                                                            <div className="text-[10px] text-slate-400 mt-0.5">
                                                            {new Date(req.createdAt).toLocaleString('en-IN', {
                                                                day: '2-digit', month: 'short', year: 'numeric',
                                                                hour: '2-digit', minute: '2-digit', hour12: true
                                                            })}
                                                            </div>
                                                        </td>
                                                        <td className="px-4 py-3 text-slate-700">
                                                            {(req.approvedByName || req.approvedBy) && req.status !== 'PENDING' ? (
                                                                <>
                                                                    <div className="font-semibold text-slate-800">{req.approvedByName || req.approvedBy}</div>
                                                                    <div className="text-[10px] text-slate-400 mt-0.5">
                                                                        {new Date(req.updatedAt || req.createdAt).toLocaleString('en-IN', {
                                                                            day: '2-digit', month: 'short', year: 'numeric',
                                                                            hour: '2-digit', minute: '2-digit', hour12: true
                                                                        })}
                                                                    </div>
                                                                </>
                                                            ) : (
                                                                <span className="text-slate-400 italic font-medium">—</span>
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-3 text-center font-bold text-slate-800">
                                                            {req.requestType === 'BULK'
                                                                ? (req.totalEntries ?? (req.students || []).reduce((acc, s) => acc + (s.concessions?.length || 0), 0))
                                                                : (req.concessions?.length || 0)}
                                                            {req.mergedRequestCount > 1 && (
                                                                <div className="text-[10px] font-medium text-slate-400">{req.mergedRequestCount} requests</div>
                                                            )}
                                                        </td>
                                                        <td className="px-4 py-3 text-center"><StatusBadge status={req.status} /></td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>

                                    {/* Pagination Controls */}
                                    <div className="px-5 py-4 border-t border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs font-semibold text-slate-500 select-none">
                                        <div className="flex items-center gap-1.5">
                                            <span>Show</span>
                                            <select
                                                value={reqPerPage}
                                                onChange={e => {
                                                    setReqPerPage(Number(e.target.value));
                                                    setReqCurrentPage(1);
                                                }}
                                                className="border border-slate-300 rounded-lg p-1.5 bg-white font-bold text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                            >
                                                <option value="5">5</option>
                                                <option value="10">10</option>
                                                <option value="25">25</option>
                                                <option value="50">50</option>
                                            </select>
                                            <span>entries per page</span>
                                        </div>

                                        <div className="flex items-center gap-2">
                                            <span>
                                                Showing {totalRequestsCount === 0 ? 0 : (reqCurrentPage - 1) * reqPerPage + 1} to{' '}
                                                {Math.min(reqCurrentPage * reqPerPage, totalRequestsCount)} of {totalRequestsCount} entries
                                            </span>
                                        </div>

                                        <div className="flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                disabled={reqCurrentPage === 1}
                                                onClick={() => setReqCurrentPage(1)}
                                                className="p-2 border border-slate-300 rounded-lg bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 transition"
                                                title="First Page"
                                            >
                                                First
                                            </button>
                                            <button
                                                type="button"
                                                disabled={reqCurrentPage === 1}
                                                onClick={() => setReqCurrentPage(prev => Math.max(prev - 1, 1))}
                                                className="p-2 border border-slate-300 rounded-lg bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 transition flex items-center justify-center"
                                                title="Previous Page"
                                            >
                                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" /></svg>
                                            </button>

                                            <span className="px-3.5 py-1.5 bg-blue-50 text-blue-600 border border-blue-100 rounded-lg font-extrabold font-mono">
                                                Page {reqCurrentPage} of {totalPagesCount}
                                            </span>

                                            <button
                                                type="button"
                                                disabled={reqCurrentPage === totalPagesCount}
                                                onClick={() => setReqCurrentPage(prev => Math.min(prev + 1, totalPagesCount))}
                                                className="p-2 border border-slate-300 rounded-lg bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 transition flex items-center justify-center"
                                                title="Next Page"
                                            >
                                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" /></svg>
                                            </button>
                                            <button
                                                type="button"
                                                disabled={reqCurrentPage === totalPagesCount}
                                                onClick={() => setReqCurrentPage(totalPagesCount)}
                                                className="p-2 border border-slate-300 rounded-lg bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 transition"
                                                title="Last Page"
                                            >
                                                Last
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )}

                        </div>
                    )}

                            {/* Request detail modal */}
                            {selectedRequest && selectedRequest.requestType === 'BULK' && (() => {
                                const req = selectedRequest;
                                const bulkStudentsList = isEditingRequest ? bulkEditStudents : (req.students || []);
                                const bulkQuotas = [...new Set(
                                    bulkStudentsList.map(st => String(st.studentQuota || st.category || '').trim().toUpperCase()).filter(Boolean)
                                )];
                                const relevantStructures = bulkQuotas.length > 0
                                    ? modalStructures.filter(s => bulkQuotas.includes(String(s.category || '').trim().toUpperCase()))
                                    : modalStructures;
                                const structureList = relevantStructures.length > 0 ? relevantStructures : modalStructures;
                                const bulkStructureYears = [...new Set(structureList.map(s => Number(s.studentYear)).filter(Boolean))].sort((a, b) => a - b);
                                const getYrSfx = yr => yr === 1 ? '1st' : yr === 2 ? '2nd' : yr === 3 ? '3rd' : `${yr}th`;

                                const bulkStructuresByQuota = {};
                                structureList.forEach(s => {
                                    const qKey = String(s.category || 'Standard').trim().toUpperCase() || 'STANDARD';
                                    if (!bulkStructuresByQuota[qKey]) bulkStructuresByQuota[qKey] = {};
                                    const rawFhId = s.feeHead?._id?.toString?.() || s.feeHead?.toString?.() || String(s.feeHead || '');
                                    const normId = normalizeFeeHeadId(rawFhId);
                                    const fhObj = feeHeads.find(h => normalizeFeeHeadId(h._id) === normId);
                                    const code = String(s.feeHead?.code || fhObj?.code || '').trim().toUpperCase();
                                    const key = code || normId;
                                    if (!key) return;
                                    if (!bulkStructuresByQuota[qKey][key]) {
                                        bulkStructuresByQuota[qKey][key] = {
                                            feeHeadId: normId,
                                            name: s.feeHead?.name || fhObj?.name || code || 'Fee Component',
                                            code: s.feeHead?.code || fhObj?.code || code || '',
                                            years: {}
                                        };
                                    }
                                    bulkStructuresByQuota[qKey][key].years[Number(s.studentYear)] = Number(s.amount) || 0;
                                });

                                const bulkStructureAmountFor = (studentQuota, entry) => {
                                    const yr = Number(entry?.studentYear);
                                    if (!yr) return undefined;
                                    const qKey = String(studentQuota || '').trim().toUpperCase();
                                    const quotaMap = (qKey && bulkStructuresByQuota[qKey])
                                        ? bulkStructuresByQuota[qKey]
                                        : Object.values(bulkStructuresByQuota)[0];
                                    if (!quotaMap) return undefined;
                                    const normId = normalizeFeeHeadId(entry?.feeHeadId);
                                    const code = String(entry?.feeHeadCode || '').trim().toUpperCase();
                                    if (code && quotaMap[code]?.years?.[yr] !== undefined) return quotaMap[code].years[yr];
                                    if (normId && quotaMap[normId]?.years?.[yr] !== undefined) return quotaMap[normId].years[yr];
                                    const fh = feeHeads.find(h => normalizeFeeHeadId(h._id) === normId);
                                    const catalogCode = String(fh?.code || '').trim().toUpperCase();
                                    if (catalogCode && quotaMap[catalogCode]?.years?.[yr] !== undefined) return quotaMap[catalogCode].years[yr];
                                    for (const sData of Object.values(quotaMap)) {
                                        if (sData.feeHeadId === normId && sData.years?.[yr] !== undefined) return sData.years[yr];
                                    }
                                    return undefined;
                                };

                                return (
                                    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
                                        <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
                                            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-slate-50/70">
                                                <div>
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 uppercase">Bulk Request</span>
                                                        <h3 className="text-base font-black text-slate-900">
                                                            {bulkStudentsList.length} Students
                                                        </h3>
                                                        <StatusBadge status={req.status} />
                                                    </div>
                                                    <p className="text-xs text-slate-500 mt-1">
                                                        {req.college} · {req.course}{req.branch ? ` (${req.branch})` : ''} · Batch {req.batch}
                                                    </p>
                                                    <p className="text-[11px] text-slate-500 mt-0.5">
                                                        Requested by <span className="font-semibold text-slate-700">{req.requestedByName || req.requestedBy}</span> on{' '}
                                                        {new Date(req.createdAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })}
                                                    </p>
                                                </div>
                                                <button onClick={closeRequestModal} className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition">
                                                    <X size={18} />
                                                </button>
                                            </div>

                                            {/* Tabs */}
                                            <div className="px-6 pt-3 pb-2 shrink-0 border-b border-slate-100 flex items-center justify-between gap-3">
                                                <div className="flex gap-1 bg-slate-100 p-1 rounded-xl w-fit">
                                                    <button type="button" onClick={() => setModalTab('request')}
                                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${modalTab === 'request' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600 hover:text-slate-800'}`}>
                                                        Requested Concessions
                                                    </button>
                                                    <button type="button" onClick={() => setModalTab('structure')} disabled={isEditingRequest}
                                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition disabled:opacity-40 ${modalTab === 'structure' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600 hover:text-slate-800'}`}>
                                                        Actual Fee Structure
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="flex-1 overflow-y-auto p-6 space-y-4">
                                                {req.remarks && (
                                                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
                                                        <span className="font-bold text-slate-800">Remarks:</span> {req.remarks}
                                                    </div>
                                                )}
                                                {req.status === 'REJECTED' && req.rejectionReason && (
                                                    <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
                                                        <span className="font-bold">Rejection Reason:</span> {req.rejectionReason}
                                                    </div>
                                                )}

                                                {modalTab === 'structure' && !isEditingRequest ? (
                                                    <div className="space-y-4">
                                                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                                                            Actual Fee Structure
                                                            {bulkQuotas.length > 0 ? ` · Quota ${bulkQuotas.join(', ')}` : ''}
                                                            {req.batch ? ` · Batch ${req.batch}` : ''}
                                                        </p>
                                                        {modalStructuresLoading ? (
                                                            <div className="border border-slate-200 rounded-xl p-10 text-center text-slate-400 italic text-xs">
                                                                Loading fee structure...
                                                            </div>
                                                        ) : Object.keys(bulkStructuresByQuota).length === 0 ? (
                                                            <div className="border border-slate-200 rounded-xl p-10 text-center text-slate-400 text-xs">
                                                                No fee structure found for this college / course / branch / batch / quota.
                                                            </div>
                                                        ) : (
                                                            Object.entries(bulkStructuresByQuota).map(([quotaLabel, quotaStructMap]) => (
                                                                <div key={quotaLabel} className="space-y-2">
                                                                    {Object.keys(bulkStructuresByQuota).length > 1 && (
                                                                        <div className="text-xs font-bold text-purple-800 bg-purple-50 border border-purple-100 px-3 py-1.5 rounded-lg inline-block">
                                                                            Quota: {quotaLabel}
                                                                        </div>
                                                                    )}
                                                                    <div className="overflow-x-auto border border-slate-200 rounded-xl">
                                                                        <table className="w-full text-xs border-collapse">
                                                                            <thead>
                                                                                <tr className="bg-slate-50 text-slate-500 text-[10px] uppercase">
                                                                                    <th className="px-3 py-2 text-left">Fee Component</th>
                                                                                    <th className="px-3 py-2 text-left">Code</th>
                                                                                    {bulkStructureYears.map(yr => (
                                                                                        <th key={yr} className="px-3 py-2 text-right">{getYrSfx(yr)} Yr (₹)</th>
                                                                                    ))}
                                                                                </tr>
                                                                            </thead>
                                                                            <tbody className="divide-y divide-slate-100">
                                                                                {Object.entries(quotaStructMap).map(([fhId, row]) => (
                                                                                    <tr key={fhId} className="bg-white">
                                                                                        <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">{row.name}</td>
                                                                                        <td className="px-3 py-2 text-slate-500 font-mono text-[10px]">{row.code || '—'}</td>
                                                                                        {bulkStructureYears.map(yr => (
                                                                                            <td key={yr} className="px-3 py-2 text-right font-bold text-slate-900">
                                                                                                {row.years[yr] !== undefined
                                                                                                    ? `₹${Number(row.years[yr]).toLocaleString('en-IN')}`
                                                                                                    : <span className="text-slate-300 font-normal">—</span>}
                                                                                            </td>
                                                                                        ))}
                                                                                    </tr>
                                                                                ))}
                                                                            </tbody>
                                                                        </table>
                                                                    </div>
                                                                </div>
                                                            ))
                                                        )}
                                                    </div>
                                                ) : (
                                                <div className="border border-slate-200 rounded-xl overflow-hidden">
                                                    <div className="overflow-x-auto">
                                                        <table className="w-full text-xs">
                                                            <thead>
                                                                <tr className="bg-slate-50 text-slate-500 text-[10px] uppercase border-b border-slate-200">
                                                                    <th className="px-3 py-2.5 text-left">#</th>
                                                                    <th className="px-3 py-2.5 text-left">Student</th>
                                                                    <th className="px-3 py-2.5 text-left">Quota</th>
                                                                    <th className="px-3 py-2.5 text-left">Fee Head</th>
                                                                    <th className="px-3 py-2.5 text-center">Year</th>
                                                                    <th className="px-3 py-2.5 text-center">Type</th>
                                                                    <th className="px-3 py-2.5 text-right">Amount</th>
                                                                    <th className="px-3 py-2.5 text-left">Remarks</th>
                                                                    {isEditingRequest && <th className="px-2 py-2.5 text-center">Action</th>}
                                                                </tr>
                                                            </thead>
                                                            <tbody className="divide-y divide-slate-100">
                                                                {bulkStudentsList.map((st, sIdx) => (
                                                                    (st.concessions || []).map((c, cIdx) => {
                                                                        const structAmt = !isEditingRequest
                                                                            ? bulkStructureAmountFor(st.studentQuota || st.category, c)
                                                                            : undefined;
                                                                        const hasStruct = structAmt !== undefined;
                                                                        const val = Number(c.amount || 0);
                                                                        const isRevised = (c.concessionType || 'REVISED') === 'REVISED';
                                                                        let diffBadge = null;
                                                                        let structCls = 'text-slate-400';
                                                                        if (hasStruct) {
                                                                            if (isRevised) {
                                                                                if (val > Number(structAmt)) {
                                                                                    structCls = 'text-rose-500 font-semibold';
                                                                                    diffBadge = `Exceeds (+₹${(val - Number(structAmt)).toLocaleString('en-IN')})`;
                                                                                } else if (val < Number(structAmt)) {
                                                                                    structCls = 'text-emerald-600 font-medium';
                                                                                    diffBadge = `Discount (-₹${(Number(structAmt) - val).toLocaleString('en-IN')})`;
                                                                                }
                                                                            } else if (val > 0) {
                                                                                structCls = 'text-emerald-600 font-medium';
                                                                                diffBadge = `Net ₹${(Number(structAmt) - val).toLocaleString('en-IN')}`;
                                                                            }
                                                                        }
                                                                        return (
                                                                        <tr key={`${st.admissionNumber}_${sIdx}_${cIdx}`} className="hover:bg-slate-50/70">
                                                                            {cIdx === 0 && (
                                                                                <>
                                                                                    <td rowSpan={st.concessions.length} className="px-3 py-2 text-slate-400 font-semibold align-top">{sIdx + 1}</td>
                                                                                    <td rowSpan={st.concessions.length} className="px-3 py-2 align-top">
                                                                                        <div className="font-bold text-slate-900">{st.studentName}</div>
                                                                                        <div className="text-[10px] text-slate-500">Adm: {st.admissionNumber}{st.pinNo ? ` · Pin: ${st.pinNo}` : ''}</div>
                                                                                    </td>
                                                                                    <td rowSpan={st.concessions.length} className="px-3 py-2 align-top">
                                                                                        <span className="bg-purple-100 text-purple-800 px-1.5 py-0.5 rounded font-bold uppercase text-[10px]">
                                                                                            {st.studentQuota || st.category || '—'}
                                                                                        </span>
                                                                                    </td>
                                                                                </>
                                                                            )}
                                                                            <td className="px-3 py-2 font-medium text-slate-800">{c.feeHeadName || c.feeHeadCode || c.feeHeadId}</td>
                                                                            <td className="px-3 py-2 text-center font-semibold text-slate-700">Yr {c.studentYear}</td>
                                                                            <td className="px-3 py-2 text-center">
                                                                                {isEditingRequest ? (
                                                                                    <select
                                                                                        value={c.concessionType || 'REVISED'}
                                                                                        onChange={e => updateBulkEditEntry(st.admissionNumber, cIdx, 'concessionType', e.target.value)}
                                                                                        className="px-1.5 py-1 text-[11px] font-semibold border border-slate-300 rounded bg-white text-slate-700"
                                                                                    >
                                                                                        <option value="REVISED">REVISED</option>
                                                                                        <option value="CONCESSION">CONCESSION</option>
                                                                                    </select>
                                                                                ) : (
                                                                                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${c.concessionType === 'CONCESSION' ? 'bg-blue-50 text-blue-700' : 'bg-amber-50 text-amber-700'}`}>
                                                                                        {c.concessionType || 'REVISED'}
                                                                                    </span>
                                                                                )}
                                                                            </td>
                                                                            <td className="px-3 py-2 text-right font-bold text-slate-900">
                                                                                {isEditingRequest ? (
                                                                                    <input
                                                                                        type="number"
                                                                                        min="0"
                                                                                        value={c.amount}
                                                                                        onChange={e => updateBulkEditEntry(st.admissionNumber, cIdx, 'amount', e.target.value)}
                                                                                        onWheel={e => e.target.blur()}
                                                                                        className="w-24 px-2 py-1 text-xs text-right border border-slate-300 rounded bg-white"
                                                                                    />
                                                                                ) : (
                                                                                    <div>
                                                                                        <div>₹{val.toLocaleString('en-IN')}</div>
                                                                                        {hasStruct && (
                                                                                            <div className={`text-[9px] mt-0.5 font-normal ${structCls}`}>
                                                                                                Structure ₹{Number(structAmt).toLocaleString('en-IN')}
                                                                                                {diffBadge && <span className="block text-[8px] opacity-90">{diffBadge}</span>}
                                                                                            </div>
                                                                                        )}
                                                                                    </div>
                                                                                )}
                                                                            </td>
                                                                            <td className="px-3 py-2 text-slate-500">
                                                                                {isEditingRequest ? (
                                                                                    <input
                                                                                        type="text"
                                                                                        value={c.remarks || ''}
                                                                                        onChange={e => updateBulkEditEntry(st.admissionNumber, cIdx, 'remarks', e.target.value)}
                                                                                        placeholder="Remarks..."
                                                                                        className="w-32 px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                                                                                    />
                                                                                ) : (
                                                                                    c.remarks || '—'
                                                                                )}
                                                                            </td>
                                                                            {isEditingRequest && (
                                                                                <td className="px-2 py-2 text-center">
                                                                                    <button
                                                                                        type="button"
                                                                                        onClick={() => removeBulkEditEntry(st.admissionNumber, cIdx)}
                                                                                        className="p-1 text-rose-500 hover:bg-rose-50 rounded transition"
                                                                                        title="Remove entry"
                                                                                    >
                                                                                        <Trash2 size={13} />
                                                                                    </button>
                                                                                </td>
                                                                            )}
                                                                        </tr>
                                                                        );
                                                                    })
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                </div>
                                                )}

                                                {modalMode === 'reject' && (
                                                    <div className="p-4 bg-rose-50/70 border border-rose-200 rounded-xl space-y-2">
                                                        <label className="block text-xs font-bold text-rose-800">Rejection Reason</label>
                                                        <textarea
                                                            rows={2}
                                                            value={rejectReason}
                                                            onChange={e => setRejectReason(e.target.value)}
                                                            placeholder="Enter reason for rejecting this bulk request..."
                                                            className="w-full p-2.5 text-xs bg-white border border-rose-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-rose-500"
                                                        />
                                                    </div>
                                                )}
                                            </div>

                                            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end gap-2">
                                                {isEditingRequest ? (
                                                    <>
                                                        <button onClick={cancelEditingBulkRequest} disabled={editSaveBusy}
                                                            className="px-3 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition">
                                                            Cancel
                                                        </button>
                                                        <button onClick={saveEditedBulkRequest} disabled={editSaveBusy}
                                                            className="px-4 py-2 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition disabled:opacity-50 flex items-center gap-1 shadow-sm">
                                                            <Save size={13} /> {editSaveBusy ? 'Saving...' : 'Save Changes'}
                                                        </button>
                                                    </>
                                                ) : (
                                                    <button onClick={closeRequestModal}
                                                        className="px-3 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition">
                                                        Close
                                                    </button>
                                                )}
                                                {req.status === 'PENDING' && modalMode === 'view' && !isEditingRequest && canRequestsWrite && (
                                                    <>
                                                        <button onClick={startEditingBulkRequest}
                                                            className="px-4 py-2 text-xs font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg transition flex items-center gap-1">
                                                            <Pencil size={13} /> Edit
                                                        </button>
                                                        <button onClick={() => setModalMode('reject')}
                                                            className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-lg transition flex items-center gap-1 shadow-sm">
                                                            <XCircle size={13} /> Reject
                                                        </button>
                                                        <button onClick={() => handleApprove(req._id)} disabled={approveBusy}
                                                            className="px-4 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition disabled:opacity-50 flex items-center gap-1 shadow-sm">
                                                            <CheckCircle size={13} /> {approveBusy ? 'Approving...' : `Approve All (${bulkStudentsList.length})`}
                                                        </button>
                                                    </>
                                                )}
                                                {req.status === 'PENDING' && modalMode === 'reject' && canRequestsWrite && (
                                                    <>
                                                        <button onClick={() => { setModalMode('view'); setRejectReason(''); }}
                                                            className="px-3 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition">
                                                            Back
                                                        </button>
                                                        <button onClick={() => handleReject(req._id)} disabled={rejectBusy || !rejectReason.trim()}
                                                            className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-lg transition disabled:opacity-50 flex items-center gap-1 shadow-sm">
                                                            <XCircle size={13} /> {rejectBusy ? 'Rejecting...' : 'Confirm Reject'}
                                                        </button>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                );
                            })()}

                            {/* Request detail modal */}
                            {selectedRequest && selectedRequest.requestType !== 'BULK' && (() => {
                                const req = selectedRequest;
                                const reqYears = [...new Set(req.concessions.map(c => c.studentYear))].sort((a, b) => a - b);
                                const byHead = {};
                                req.concessions.forEach(c => {
                                    const resolved = resolveFeeHeadDisplay(c);
                                    const key = resolved.feeHeadId || normalizeFeeHeadId(c.feeHeadId);
                                    if (!byHead[key]) {
                                        byHead[key] = {
                                            name: resolved.name,
                                            code: resolved.code,
                                            concessionType: c.concessionType,
                                            years: {},
                                            yearsRemarks: {}
                                        };
                                    }
                                    byHead[key].years[c.studentYear] = c.amount;
                                    if (c.remarks) {
                                        byHead[key].yearsRemarks[c.studentYear] = c.remarks;
                                    }
                                    byHead[key].concessionType = c.concessionType;
                                    // Keep ObjectId-resolved catalog fields; do not let stale stored code overwrite
                                    byHead[key].name = resolved.name;
                                    byHead[key].code = resolved.code;
                                });

                                const structureYears = [...new Set(modalStructures.map(s => Number(s.studentYear)).filter(Boolean))]
                                    .sort((a, b) => a - b);
                                const structureByHead = {};
                                modalStructures.forEach(s => {
                                    const rawFhId = s.feeHead?._id?.toString?.() || s.feeHead?.toString?.() || String(s.feeHead || '');
                                    const normId = normalizeFeeHeadId(rawFhId);
                                    const fhObj = feeHeads.find(h => normalizeFeeHeadId(h._id) === normId);
                                    const code = String(s.feeHead?.code || fhObj?.code || '').trim().toUpperCase();

                                    const key = code || normId;
                                    if (!key) return;

                                    if (!structureByHead[key]) {
                                        structureByHead[key] = {
                                            feeHeadId: normId,
                                            name: s.feeHead?.name || fhObj?.name || code || 'Fee Component',
                                            code: s.feeHead?.code || fhObj?.code || code || '',
                                            years: {}
                                        };
                                    }
                                    const yr = Number(s.studentYear);
                                    structureByHead[key].years[yr] = Number(s.amount) || 0;
                                });

                                const getYrSfx = yr => yr === 1 ? '1st' : yr === 2 ? '2nd' : yr === 3 ? '3rd' : `${yr}th`;

                                // Year columns available while editing: request years + structure years + any added
                                const editYears = [...new Set([
                                    ...reqYears,
                                    ...structureYears,
                                    ...editRows.flatMap(r => Object.keys(r.years).map(Number))
                                ])].filter(Boolean).sort((a, b) => a - b);
                                const usedEditHeadIds = new Set(editRows.map(r => r.feeHeadId));
                                const availableEditHeads = feeHeads.filter(h => !usedEditHeadIds.has(normalizeFeeHeadId(h._id)));

                                const structureAmountFor = (fhId, rowObj, yr) => {
                                    const normId = normalizeFeeHeadId(fhId);
                                    const code = String(rowObj?.code || '').trim().toUpperCase();

                                    if (code && structureByHead[code]?.years?.[yr] !== undefined) {
                                        return structureByHead[code].years[yr];
                                    }
                                    if (normId && structureByHead[normId]?.years?.[yr] !== undefined) {
                                        return structureByHead[normId].years[yr];
                                    }
                                    const fh = feeHeads.find(h => normalizeFeeHeadId(h._id) === normId);
                                    const catalogCode = String(fh?.code || '').trim().toUpperCase();
                                    if (catalogCode && structureByHead[catalogCode]?.years?.[yr] !== undefined) {
                                        return structureByHead[catalogCode].years[yr];
                                    }
                                    for (const sData of Object.values(structureByHead)) {
                                        if (sData.feeHeadId === normId && sData.years?.[yr] !== undefined) {
                                            return sData.years[yr];
                                        }
                                    }
                                    return undefined;
                                };

                                return (
                                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
                                        onClick={() => { if (!isEditingRequest) closeRequestModal(); }}>
                                        <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col"
                                            onClick={e => e.stopPropagation()}>

                                            <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
                                                <div>
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <h3 className="text-base font-bold text-slate-900">{req.studentName}</h3>
                                                        <StatusBadge status={req.status} />
                                                    </div>
                                                    <p className="text-xs text-slate-500 mt-1">
                                                        Adm: <b>{req.admissionNumber}</b> &nbsp;|&nbsp;
                                                        Pin: <b>{req.pinNo}</b> &nbsp;|&nbsp;
                                                        {req.college} — {req.course} / {req.branch} &nbsp;|&nbsp;
                                                        Batch: <b>{req.batch}</b> &nbsp;|&nbsp;
                                                        {(() => {
                                                            const firstMerit = Array.isArray(req.meritStatusRecords) && req.meritStatusRecords.length > 0
                                                                ? (req.meritStatusRecords.find(m => Number(m.student_year) === 1) || req.meritStatusRecords[0])
                                                                : null;
                                                            const meritVal = (firstMerit ? firstMerit.merit_status : (req.meritStatus || req.merit_status || '')).toString().trim();
                                                            const isYes = meritVal.toLowerCase() === 'yes';
                                                            return (
                                                                <>
                                                                    Quota: <b className="uppercase">{req.studentQuota || '—'}</b> &nbsp;|&nbsp;
                                                                    Merit: <b className={`uppercase ${isYes ? 'text-emerald-700 font-bold' : ''}`}>{meritVal ? meritVal.toUpperCase() : '—'}</b>
                                                                </>
                                                            );
                                                        })()}
                                                    </p>
                                                    <div className="mt-2.5 max-w-md" ref={refDropdownRef}>
                                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                                                            Reference
                                                        </label>
                                                        {!isEditingReference ? (
                                                            <div className="flex items-center gap-2">
                                                                <div className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-800">
                                                                    {req.referenceName || <span className="text-slate-400">No reference set</span>}
                                                                </div>
                                                                {canRequestsWrite && (
                                                                <button
                                                                    type="button"
                                                                    onClick={startEditingReference}
                                                                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 transition"
                                                                >
                                                                    <Pencil size={13} />
                                                                    Edit
                                                                </button>
                                                                )}
                                                            </div>
                                                        ) : canRequestsWrite ? (
                                                            <div className="flex items-center gap-2">
                                                                <div className="relative flex-1 min-w-0">
                                                                    <div className="flex items-center gap-1.5 border border-slate-200 rounded-lg bg-white px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-blue-100 focus-within:border-blue-300">
                                                                        <Search size={14} className="text-slate-400 shrink-0" />
                                                                        <input
                                                                            type="text"
                                                                            value={refDropdownOpen ? refSearchTerm : (referenceDraft || '')}
                                                                            onChange={(e) => handleReferenceSearchChange(e.target.value)}
                                                                            onFocus={() => {
                                                                                setRefDropdownOpen(true);
                                                                                setRefSearchTerm('');
                                                                                void loadSavedReferenceNames();
                                                                            }}
                                                                            placeholder={referenceDraft || 'Search by name or employee ID…'}
                                                                            className="w-full text-xs text-slate-800 outline-none bg-transparent placeholder:text-slate-400"
                                                                            disabled={referenceSaveBusy}
                                                                            autoFocus
                                                                        />
                                                                        <ChevronDown size={14} className="text-slate-400 shrink-0" />
                                                                    </div>
                                                                    {refDropdownOpen && (
                                                                        <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-64 overflow-y-auto">
                                                                            <div className="px-3 py-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider bg-slate-50 border-b border-slate-100">
                                                                                Saved references
                                                                            </div>
                                                                            {savedReferencesLoading ? (
                                                                                <div className="p-3 text-center text-slate-500 text-xs">Loading saved names…</div>
                                                                            ) : (
                                                                                <>
                                                                                    <button
                                                                                        type="button"
                                                                                        className="w-full text-left px-3 py-2 hover:bg-slate-50 border-b border-slate-50 text-xs text-slate-600"
                                                                                        onClick={() => selectSavedReference('')}
                                                                                    >
                                                                                        No reference
                                                                                    </button>
                                                                                    {filteredSavedReferenceNames.map((name) => (
                                                                                        <button
                                                                                            type="button"
                                                                                            key={name}
                                                                                            className="w-full text-left px-3 py-2 hover:bg-slate-50 border-b border-slate-50 last:border-b-0"
                                                                                            onClick={() => selectSavedReference(name)}
                                                                                        >
                                                                                            <p className="text-xs font-bold text-slate-800">{name}</p>
                                                                                            <p className="text-[10px] text-slate-400 mt-0.5">Used on previous admissions</p>
                                                                                        </button>
                                                                                    ))}
                                                                                    {filteredSavedReferenceNames.length === 0 && (
                                                                                        <div className="px-3 py-2 text-[11px] text-slate-400 italic border-b border-slate-100">
                                                                                            {refSearchTerm.trim() ? 'No saved names match your search' : 'No saved reference names yet'}
                                                                                        </div>
                                                                                    )}
                                                                                </>
                                                                            )}

                                                                            {refSearchTerm.trim().length >= 2 && (
                                                                                <>
                                                                                    <div className="px-3 py-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider bg-slate-50 border-b border-t border-slate-100">
                                                                                        HRMS employees
                                                                                    </div>
                                                                                    {refSearchLoading ? (
                                                                                        <div className="p-3 text-center text-slate-500 text-xs">Searching employees…</div>
                                                                                    ) : refSearchResults.map((emp) => (
                                                                                        <button
                                                                                            type="button"
                                                                                            key={emp._id}
                                                                                            className="w-full text-left px-3 py-2 hover:bg-blue-50 border-b border-slate-50 last:border-b-0"
                                                                                            onClick={() => selectReferenceEmployee(emp)}
                                                                                        >
                                                                                            <p className="text-xs font-bold text-slate-800">
                                                                                                {emp.employee_name}{' '}
                                                                                                <span className="font-normal text-slate-500">({emp.emp_no})</span>
                                                                                            </p>
                                                                                            <p className="text-[10px] text-slate-400 mt-0.5">
                                                                                                {emp.designation_id?.designation_name || emp.designation_id?.name || 'N/A'}
                                                                                                {' · '}
                                                                                                {emp.department_id?.department_name || emp.department_id?.name || 'N/A'}
                                                                                            </p>
                                                                                        </button>
                                                                                    ))}
                                                                                    {!refSearchLoading && refSearchResults.length === 0 && (
                                                                                        <div className="p-3 text-center text-slate-500 text-xs">No employees found</div>
                                                                                    )}
                                                                                </>
                                                                            )}

                                                                            {referenceDraft ? (
                                                                                <button
                                                                                    type="button"
                                                                                    className="w-full text-left px-3 py-2 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 border-t border-slate-100"
                                                                                    onClick={() => {
                                                                                        setReferenceDraft('');
                                                                                        setRefSearchTerm('');
                                                                                        setRefDropdownOpen(false);
                                                                                    }}
                                                                                >
                                                                                    Clear reference
                                                                                </button>
                                                                            ) : null}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                                <button
                                                                    type="button"
                                                                    onClick={cancelEditingReference}
                                                                    disabled={referenceSaveBusy}
                                                                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 disabled:opacity-40 transition"
                                                                >
                                                                    Cancel
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={saveRequestReference}
                                                                    disabled={
                                                                        referenceSaveBusy
                                                                        || String(referenceDraft || '').trim() === String(req.referenceName || '').trim()
                                                                    }
                                                                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
                                                                >
                                                                    <Save size={13} />
                                                                    {referenceSaveBusy ? 'Saving…' : 'Save'}
                                                                </button>
                                                            </div>
                                                        ) : null}
                                                    </div>
                                                    <p className="text-[10px] text-slate-400 mt-1">
                                                        Requested by <b>{req.requestedByName || req.requestedBy}</b> on{' '}
                                                        {new Date(req.createdAt).toLocaleString('en-IN', {
                                                            day: '2-digit', month: 'short', year: 'numeric',
                                                            hour: '2-digit', minute: '2-digit', hour12: true
                                                        })}
                                                        {req.mergedRequestCount > 1 && (
                                                            <> · Combined from {req.mergedRequestCount} requests; latest value kept for the same fee head</>
                                                        )}
                                                    </p>
                                                    {req.status === 'APPROVED' && (
                                                        <p className="text-[10px] text-emerald-600 mt-0.5">
                                                            Approved by <b>{req.approvedByName || req.approvedBy}</b>
                                                        </p>
                                                    )}
                                                    {req.status === 'REJECTED' && (
                                                        <p className="text-[10px] text-rose-600 mt-0.5">
                                                            Rejected by <b>{req.approvedByName || req.approvedBy}</b>
                                                            {req.rejectionReason && <> — "{req.rejectionReason}"</>}
                                                        </p>
                                                    )}
                                                    {req.status === 'CANCELLED' && (
                                                        <p className="text-[10px] text-slate-600 mt-0.5">
                                                            Cancelled {req.studentStatus ? <>— Student admission is <b className="text-rose-600">{req.studentStatus}</b></> : ''}
                                                        </p>
                                                    )}
                                                </div>
                                                <button onClick={closeRequestModal}
                                                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition">
                                                    <X size={18} />
                                                </button>
                                            </div>

                                            {/* Tabs */}
                                            <div className="px-5 pt-3 shrink-0 border-b border-slate-100 flex items-center justify-between gap-3">
                                                <div className="flex gap-1 bg-slate-100 p-1 rounded-xl w-fit">
                                                    <button type="button" onClick={() => setModalTab('request')}
                                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${modalTab === 'request' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600 hover:text-slate-800'}`}>
                                                        Requested Concessions
                                                    </button>
                                                    <button type="button" onClick={() => setModalTab('structure')} disabled={isEditingRequest}
                                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition disabled:opacity-40 ${modalTab === 'structure' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600 hover:text-slate-800'}`}>
                                                        Actual Fee Structure
                                                    </button>
                                                </div>
                                                {((req.status === 'PENDING' && canRequestsWrite) || (req.status === 'APPROVED' && canEditApprovedRequest)) && modalTab === 'request' && !isEditingRequest && (
                                                    <button type="button" onClick={startEditingRequest}
                                                        className="mb-1 px-3 py-1.5 text-xs font-bold text-blue-600 bg-blue-50 border border-blue-100 rounded-lg hover:bg-blue-100 transition flex items-center gap-1">
                                                        <Pencil size={12} /> Edit Entries
                                                    </button>
                                                )}
                                            </div>

                                            <div className="p-5 overflow-y-auto flex-1">
                                                {errorMessage && (
                                                    <div className="mb-3 p-3 bg-rose-50 text-rose-700 rounded-lg border border-rose-200 text-xs font-semibold">
                                                        {errorMessage}
                                                    </div>
                                                )}

                                                {modalTab === 'request' && isEditingRequest && (
                                                    <>
                                                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
                                                            {req.status === 'APPROVED' ? 'Editing Approved Concession Amounts' : 'Editing Request Entries · leave a cell blank to drop that year'}
                                                        </p>
                                                        <div className="overflow-x-auto border border-blue-200 rounded-xl">
                                                            <table className="w-full text-xs border-collapse">
                                                                <thead>
                                                                    <tr className="bg-blue-50/60 text-slate-500 text-[10px] uppercase">
                                                                        <th className="px-3 py-2 text-left">Fee Component</th>
                                                                        <th className="px-3 py-2 text-center">Type</th>
                                                                        {editYears.map(yr => (
                                                                            <th key={yr} className="px-3 py-2 text-right">{getYrSfx(yr)} Yr (₹)</th>
                                                                        ))}
                                                                        {req.status !== 'APPROVED' && <th className="px-3 py-2 text-center w-10"></th>}
                                                                    </tr>
                                                                </thead>
                                                                <tbody className="divide-y divide-slate-100">
                                                                    {editRows.length === 0 && (
                                                                        <tr>
                                                                            <td colSpan={editYears.length + 3} className="px-3 py-6 text-center text-slate-400 italic">
                                                                                No fee components. Add one below.
                                                                            </td>
                                                                        </tr>
                                                                    )}
                                                                    {editRows.map(row => {
                                                                        const fh = feeHeads.find(h => normalizeFeeHeadId(h._id) === row.feeHeadId);
                                                                        return (
                                                                            <tr key={row.key} className="bg-white">
                                                                                <td className="px-3 py-2">
                                                                                    <select value={row.feeHeadId} disabled={req.status === 'APPROVED'}
                                                                                        onChange={e => updateEditRow(row.key, { feeHeadId: normalizeFeeHeadId(e.target.value) })}
                                                                                        className="w-44 border border-slate-300 rounded-lg px-2 py-1.5 text-xs bg-white">
                                                                                        {!fh && <option value={row.feeHeadId}>Unknown ({row.feeHeadId})</option>}
                                                                                        {feeHeads
                                                                                            .filter(h => normalizeFeeHeadId(h._id) === row.feeHeadId || !usedEditHeadIds.has(normalizeFeeHeadId(h._id)))
                                                                                            .map(h => (
                                                                                                <option key={h._id} value={normalizeFeeHeadId(h._id)}>
                                                                                                    {h.name} ({h.code})
                                                                                                </option>
                                                                                            ))}
                                                                                    </select>
                                                                                </td>
                                                                                <td className="px-3 py-2 text-center">
                                                                                    <select value={row.concessionType} disabled={req.status === 'APPROVED'}
                                                                                        onChange={e => updateEditRow(row.key, { concessionType: e.target.value })}
                                                                                        className="border border-slate-300 rounded-lg px-2 py-1.5 text-[10px] font-bold bg-white">
                                                                                        <option value="CONCESSION">CONCESSION</option>
                                                                                        <option value="REVISED">REVISED</option>
                                                                                    </select>
                                                                                </td>
                                                                                {editYears.map(yr => {
                                                                                    const structAmt = structureAmountFor(row.feeHeadId, row, yr);
                                                                                    const val = row.years[yr] ?? '';
                                                                                    const exceeds = row.concessionType === 'REVISED'
                                                                                        && structAmt !== undefined
                                                                                        && String(val).trim() !== ''
                                                                                        && Number(val) > Number(structAmt);
                                                                                    return (
                                                                                        <td key={yr} className="px-2 py-2 text-right">
                                                                                            <input type="number" min="0" value={val}
                                                                                                onChange={e => updateEditAmount(row.key, yr, e.target.value)}
                                                                                                onWheel={e => e.target.blur()}
                                                                                                placeholder="—"
                                                                                                className={`w-24 border rounded-lg px-2 py-1.5 text-xs text-right bg-white ${exceeds ? 'border-rose-400 text-rose-600' : 'border-slate-300'}`} />
                                                                                            {structAmt !== undefined && (
                                                                                                <div className={`text-[9px] mt-0.5 ${exceeds ? 'text-rose-500 font-bold' : 'text-slate-400'}`}>
                                                                                                    Structure ₹{Number(structAmt).toLocaleString()}
                                                                                                </div>
                                                                                            )}
                                                                                        </td>
                                                                                    );
                                                                                })}
                                                                                {req.status !== 'APPROVED' && (
                                                                                <td className="px-3 py-2 text-center">
                                                                                    <button type="button" onClick={() => removeEditRow(row.key)}
                                                                                        title="Remove fee component"
                                                                                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 transition">
                                                                                        <Trash2 size={13} />
                                                                                    </button>
                                                                                </td>
                                                                                )}
                                                                            </tr>
                                                                        );
                                                                    })}
                                                                </tbody>
                                                            </table>
                                                        </div>

                                                        {req.status !== 'APPROVED' && (
                                                        <div className="mt-3 flex flex-wrap items-center gap-2">
                                                            <select value={editNewHeadId} onChange={e => setEditNewHeadId(e.target.value)}
                                                                className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs bg-white">
                                                                <option value="">Add fee component...</option>
                                                                {availableEditHeads.map(h => (
                                                                    <option key={h._id} value={normalizeFeeHeadId(h._id)}>
                                                                        {h.name} ({h.code})
                                                                    </option>
                                                                ))}
                                                            </select>
                                                            <button type="button" onClick={addEditRow} disabled={!editNewHeadId}
                                                                className="px-3 py-1.5 text-xs font-bold text-blue-600 bg-blue-50 border border-blue-100 rounded-lg hover:bg-blue-100 disabled:opacity-40 transition flex items-center gap-1">
                                                                <Plus size={12} /> Add
                                                            </button>
                                                            <button type="button"
                                                                onClick={() => {
                                                                    const nextYr = (editYears[editYears.length - 1] || 0) + 1;
                                                                    setEditRows(rows => rows.map(r => ({ ...r, years: { ...r.years, [nextYr]: r.years[nextYr] ?? '' } })));
                                                                }}
                                                                className="px-3 py-1.5 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition flex items-center gap-1">
                                                                <Plus size={12} /> Add Year
                                                            </button>
                                                        </div>
                                                        )}
                                                    </>
                                                )}

                                                {modalTab === 'request' && !isEditingRequest && (
                                                    <>
                                                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
                                                            Requested Concessions ({req.concessions.length} entries)
                                                        </p>
                                                        <div className="overflow-x-auto border border-slate-200 rounded-xl">
                                                            <table className="w-full text-xs border-collapse">
                                                                <thead>
                                                                    <tr className="bg-slate-50 text-slate-500 text-[10px] uppercase">
                                                                        <th className="px-3 py-2 text-left">Fee Component</th>
                                                                        <th className="px-3 py-2 text-left">Code</th>
                                                                        <th className="px-3 py-2 text-center">Type</th>
                                                                        {reqYears.map(yr => (
                                                                            <th key={yr} className="px-3 py-2 text-right">{getYrSfx(yr)} Yr (₹)</th>
                                                                        ))}
                                                                    </tr>
                                                                </thead>
                                                                <tbody className="divide-y divide-slate-100">
                                                                    {Object.entries(byHead).map(([fhId, row]) => (
                                                                        <tr key={fhId} className="bg-white">
                                                                            <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">{row.name}</td>
                                                                            <td className="px-3 py-2 text-slate-500 font-mono text-[10px]">{row.code || '—'}</td>
                                                                            <td className="px-3 py-2 text-center">
                                                                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${row.concessionType === 'CONCESSION' ? 'bg-amber-50 text-amber-700 border-amber-100' : 'bg-emerald-50 text-emerald-700 border-emerald-100'}`}>
                                                                                    {row.concessionType}
                                                                                </span>
                                                                            </td>
                                                                            {reqYears.map(yr => {
                                                                                const structAmt = structureAmountFor(fhId, row, yr);
                                                                                const hasStruct = structAmt !== undefined;
                                                                                const hasVal = row.years[yr] !== undefined;
                                                                                const val = hasVal ? Number(row.years[yr]) : undefined;
                                                                                const isRevised = row.concessionType === 'REVISED';

                                                                                let valueColorClass = 'text-slate-900 font-bold';
                                                                                let structColorClass = 'text-slate-400 font-normal';
                                                                                let diffBadge = null;

                                                                                if (hasVal) {
                                                                                    if (isRevised) {
                                                                                        if (hasStruct) {
                                                                                            if (val > Number(structAmt)) {
                                                                                                valueColorClass = 'text-rose-600 font-bold';
                                                                                                structColorClass = 'text-rose-500 font-bold';
                                                                                                diffBadge = `Exceeds (+₹${(val - Number(structAmt)).toLocaleString('en-IN')})`;
                                                                                            } else if (val < Number(structAmt)) {
                                                                                                const diffAmt = Number(structAmt) - val;
                                                                                                if (diffAmt <= 5000) {
                                                                                                    valueColorClass = 'text-emerald-600 font-bold';
                                                                                                    structColorClass = 'text-emerald-600 font-medium';
                                                                                                } else {
                                                                                                    valueColorClass = 'text-amber-600 font-bold';
                                                                                                    structColorClass = 'text-amber-600 font-medium';
                                                                                                }
                                                                                                diffBadge = `Discount (-₹${diffAmt.toLocaleString('en-IN')})`;
                                                                                            } else {
                                                                                                valueColorClass = 'text-slate-900 font-bold';
                                                                                                structColorClass = 'text-slate-400 font-normal';
                                                                                            }
                                                                                        }
                                                                                    } else {
                                                                                        // CONCESSION type
                                                                                        if (val > 0) {
                                                                                            if (val <= 5000) {
                                                                                                valueColorClass = 'text-emerald-600 font-bold';
                                                                                                structColorClass = 'text-emerald-600 font-medium';
                                                                                            } else {
                                                                                                valueColorClass = 'text-amber-600 font-bold';
                                                                                                structColorClass = 'text-amber-600 font-medium';
                                                                                            }
                                                                                            if (hasStruct) {
                                                                                                diffBadge = `Net ₹${(Number(structAmt) - val).toLocaleString('en-IN')}`;
                                                                                            }
                                                                                        } else if (val < 0) {
                                                                                            valueColorClass = 'text-rose-600 font-bold';
                                                                                            structColorClass = 'text-rose-500 font-bold';
                                                                                            diffBadge = `Exceeds (+₹${Math.abs(val).toLocaleString('en-IN')})`;
                                                                                        }
                                                                                    }
                                                                                }

                                                                                return (
                                                                                    <td key={yr} className="px-3 py-2 text-right">
                                                                                        {hasVal ? (
                                                                                            <div className={`text-xs ${valueColorClass}`}>
                                                                                                ₹{val.toLocaleString('en-IN')}
                                                                                            </div>
                                                                                        ) : (
                                                                                            <span className="text-slate-300 font-normal">—</span>
                                                                                        )}
                                                                                        {hasStruct && (
                                                                                            <div className={`text-[9px] mt-0.5 ${structColorClass}`}>
                                                                                                Structure ₹{Number(structAmt).toLocaleString('en-IN')}
                                                                                                {diffBadge && <span className="block text-[8px] opacity-90">{diffBadge}</span>}
                                                                                            </div>
                                                                                        )}
                                                                                        {row.yearsRemarks?.[yr] && (
                                                                                            <div className="text-[9px] text-amber-800 font-medium italic mt-0.5 truncate max-w-[130px] ml-auto" title={row.yearsRemarks[yr]}>
                                                                                                "{row.yearsRemarks[yr]}"
                                                                                            </div>
                                                                                        )}
                                                                                    </td>
                                                                                );
                                                                            })}
                                                                        </tr>
                                                                    ))}
                                                                </tbody>
                                                            </table>
                                                        </div>
                                                    </>
                                                )}

                                                {modalTab === 'structure' && !isEditingRequest && (
                                                    <>
                                                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
                                                            Actual Fee Structure
                                                            {req.studentQuota ? ` · Quota ${req.studentQuota}` : ''}
                                                            {req.batch ? ` · Batch ${req.batch}` : ''}
                                                        </p>
                                                        {modalStructuresLoading ? (
                                                            <div className="border border-slate-200 rounded-xl p-10 text-center text-slate-400 italic text-xs">
                                                                Loading fee structure...
                                                            </div>
                                                        ) : Object.keys(structureByHead).length === 0 ? (
                                                            <div className="border border-slate-200 rounded-xl p-10 text-center text-slate-400 text-xs">
                                                                No fee structure found for this student’s college / course / branch / batch / quota.
                                                            </div>
                                                        ) : (
                                                            <div className="overflow-x-auto border border-slate-200 rounded-xl">
                                                                <table className="w-full text-xs border-collapse">
                                                                    <thead>
                                                                        <tr className="bg-slate-50 text-slate-500 text-[10px] uppercase">
                                                                            <th className="px-3 py-2 text-left">Fee Component</th>
                                                                            <th className="px-3 py-2 text-left">Code</th>
                                                                            {structureYears.map(yr => (
                                                                                <th key={yr} className="px-3 py-2 text-right">{getYrSfx(yr)} Yr (₹)</th>
                                                                            ))}
                                                                        </tr>
                                                                    </thead>
                                                                    <tbody className="divide-y divide-slate-100">
                                                                        {Object.entries(structureByHead).map(([fhId, row]) => (
                                                                            <tr key={fhId} className="bg-white">
                                                                                <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">{row.name}</td>
                                                                                <td className="px-3 py-2 text-slate-500 font-mono text-[10px]">{row.code || '—'}</td>
                                                                                {structureYears.map(yr => (
                                                                                    <td key={yr} className="px-3 py-2 text-right font-bold text-slate-900">
                                                                                        {row.years[yr] !== undefined
                                                                                            ? `₹${Number(row.years[yr]).toLocaleString()}`
                                                                                            : <span className="text-slate-300 font-normal">—</span>}
                                                                                    </td>
                                                                                ))}
                                                                            </tr>
                                                                        ))}
                                                                    </tbody>
                                                                </table>
                                                            </div>
                                                        )}
                                                    </>
                                                )}

                                                {/* Request Remarks / Justification section placed AFTER the table */}
                                                {!isEditingRequest && (
                                                    <div className="mt-4 p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
                                                        <div className="flex items-center justify-between gap-2 mb-2">
                                                            <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                                                                <MessageSquare size={14} className="text-blue-600 shrink-0" />
                                                                Request Remarks / Justification
                                                            </div>
                                                            {!isEditingRemarks && canRequestsWrite && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setRemarksDraft(req.remarks || '');
                                                                        setIsEditingRemarks(true);
                                                                    }}
                                                                    className="px-2.5 py-1 text-[11px] font-bold text-blue-600 bg-blue-50 border border-blue-100 rounded-lg hover:bg-blue-100 transition flex items-center gap-1"
                                                                >
                                                                    <Pencil size={12} /> {req.remarks ? 'Edit' : 'Add Remarks'}
                                                                </button>
                                                            )}
                                                        </div>

                                                        {isEditingRemarks ? (
                                                            <div className="space-y-2 mt-2">
                                                                <textarea
                                                                    value={remarksDraft}
                                                                    onChange={(e) => setRemarksDraft(e.target.value)}
                                                                    placeholder="Enter request remarks / justification..."
                                                                    rows={3}
                                                                    disabled={remarksSaveBusy}
                                                                    className="w-full p-2.5 text-xs text-slate-800 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-100 focus:border-blue-400 outline-none resize-y"
                                                                />
                                                                <div className="flex items-center justify-end gap-2">
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => setIsEditingRemarks(false)}
                                                                        disabled={remarksSaveBusy}
                                                                        className="px-3 py-1.5 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition"
                                                                    >
                                                                        Cancel
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={saveRequestRemarks}
                                                                        disabled={remarksSaveBusy}
                                                                        className="px-3 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 transition flex items-center gap-1 shadow-sm"
                                                                    >
                                                                        <Save size={12} />
                                                                        {remarksSaveBusy ? 'Saving...' : 'Save Remarks'}
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <div className="text-xs text-slate-800 font-medium whitespace-pre-wrap">
                                                                {req.remarks ? (
                                                                    req.remarks
                                                                ) : (
                                                                    <span className="text-slate-400 italic">No remarks provided</span>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                )}

                                                {modalMode === 'reject' && !isEditingRequest && canRequestsWrite && (
                                                    <div className="mt-4 p-3 rounded-xl border border-rose-200 bg-rose-50/60">
                                                        <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                                                            Rejection Reason <span className="text-rose-500">*</span>
                                                        </label>
                                                        <input type="text" value={rejectReason} onChange={e => setRejectReason(e.target.value)}
                                                            placeholder="Enter reason for rejection..."
                                                            className="w-full border border-slate-300 rounded-lg p-2.5 text-xs bg-white" />
                                                    </div>
                                                )}
                                            </div>

                                            <div className="px-5 py-4 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2 shrink-0 bg-slate-50/50">
                                                {isEditingRequest ? (
                                                    <>
                                                        <button onClick={cancelEditingRequest} disabled={editSaveBusy}
                                                            className="px-3 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition disabled:opacity-50">
                                                            Cancel
                                                        </button>
                                                        <button onClick={saveEditedRequest} disabled={editSaveBusy}
                                                            className="px-4 py-2 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition disabled:opacity-50 flex items-center gap-1 shadow-sm">
                                                            <Save size={13} /> {editSaveBusy ? 'Saving...' : 'Save Changes'}
                                                        </button>
                                                    </>
                                                ) : (
                                                <button onClick={closeRequestModal}
                                                    className="px-3 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition">
                                                    Close
                                                </button>
                                                )}
                                                {req.status === 'PENDING' && modalMode === 'view' && !isEditingRequest && canRequestsWrite && (
                                                    <>
                                                        <button onClick={() => setModalMode('reject')}
                                                            className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-lg transition flex items-center gap-1 shadow-sm">
                                                            <XCircle size={13} /> Reject
                                                        </button>
                                                        <button onClick={() => handleApprove(req._id)} disabled={approveBusy}
                                                            className="px-4 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition disabled:opacity-50 flex items-center gap-1 shadow-sm">
                                                            <CheckCircle size={13} /> {approveBusy ? 'Approving...' : 'Approve'}
                                                        </button>
                                                    </>
                                                )}
                                                {req.status === 'PENDING' && modalMode === 'reject' && canRequestsWrite && (
                                                    <>
                                                        <button onClick={() => { setModalMode('view'); setRejectReason(''); }}
                                                            className="px-3 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition">
                                                            Back
                                                        </button>
                                                        <button onClick={() => handleReject(req._id)} disabled={rejectBusy || !rejectReason.trim()}
                                                            className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-lg transition disabled:opacity-50 flex items-center gap-1 shadow-sm">
                                                            <XCircle size={13} /> {rejectBusy ? 'Rejecting...' : 'Confirm Reject'}
                                                        </button>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                );
                            })()}

                            {/* Approve success modal */}
                            {approveSuccess && (
                                <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
                                    onClick={() => setApproveSuccess(null)}>
                                    <div className="bg-white rounded-2xl shadow-2xl border border-emerald-100 w-full max-w-md overflow-hidden"
                                        onClick={e => e.stopPropagation()}>
                                        <div className="px-6 pt-8 pb-4 text-center">
                                            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-emerald-50 border border-emerald-100 flex items-center justify-center">
                                                <CheckCircle size={32} className="text-emerald-600" />
                                            </div>
                                            <h3 className="text-lg font-black text-slate-900">Request Approved</h3>
                                            <p className="text-sm text-slate-500 mt-2 leading-relaxed">
                                                Concession request has been approved and fees updated successfully.
                                            </p>
                                        </div>
                                        <div className="mx-6 mb-5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-left text-xs space-y-1.5">
                                            <p className="font-bold text-slate-800 text-sm">{approveSuccess.studentName}</p>
                                            <p className="text-slate-500">
                                                Adm: <b className="text-slate-700">{approveSuccess.admissionNumber || '—'}</b>
                                                {approveSuccess.pinNo ? <> &nbsp;|&nbsp; Pin: <b className="text-slate-700">{approveSuccess.pinNo}</b></> : null}
                                            </p>
                                            {(approveSuccess.college || approveSuccess.course) && (
                                                <p className="text-slate-500">
                                                    {[approveSuccess.college, approveSuccess.course, approveSuccess.branch]
                                                        .filter(Boolean).join(' — ')}
                                                    {approveSuccess.batch ? <> &nbsp;|&nbsp; Batch <b className="text-slate-700">{approveSuccess.batch}</b></> : null}
                                                </p>
                                            )}
                                            {approveSuccess.entryCount > 0 && (
                                                <p className="text-emerald-700 font-semibold pt-1">
                                                    {approveSuccess.entryCount} concession {approveSuccess.entryCount === 1 ? 'entry' : 'entries'} applied
                                                </p>
                                            )}
                                        </div>
                                        <div className="px-6 pb-6">
                                            <button type="button" onClick={() => setApproveSuccess(null)}
                                                className="w-full py-2.5 text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition shadow-sm">
                                                Done
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )}

                    {/* ══════════════════════════════════════════════════
                        REPORTS TAB
                    ══════════════════════════════════════════════════ */}
                    {activeTab === 'register' && canRequests && (
                        <div className="space-y-4 animate-fadeIn">

                            {/* Controls row: filters + print all */}
                            <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 space-y-3">
                                {/* Status pills */}
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div className="flex flex-wrap gap-2 items-center">
                                        <span className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-100 uppercase">
                                            Approved only
                                        </span>
                                    </div>
                                    <button
                                        onClick={handleRegPrintAll}
                                        disabled={regPrintAllBusy || regRequests.length === 0 || !regFilters.college || !regFilters.course || !regFilters.branch || !regFilters.batch}
                                        title={(!regFilters.college || !regFilters.course || !regFilters.branch || !regFilters.batch) ? 'Please select all filters (College, Course, Branch, Batch) to enable Print All' : 'Print all approved records'}
                                        className="flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold rounded-lg transition shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0">
                                        <Printer size={14} />
                                        {regPrintAllBusy ? 'Printing...' : `Print All (${regRequests.length})`}
                                    </button>
                                </div>

                                {/* Filter dropdowns + search */}
                                <div className="flex flex-col xl:flex-row gap-3 items-end">
                                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 flex-1">
                                        <div>
                                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">College</label>
                                            <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                                value={regFilters.college} onChange={handleRegCollegeChange}>
                                                <option value="">All Colleges</option>
                                                {colleges.map(c => <option key={c} value={c}>{c}</option>)}
                                            </select>
                                        </div>
                                        <div>
                                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Batch</label>
                                            <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                                value={regFilters.batch} onChange={e => setRegFilters(f => ({ ...f, batch: e.target.value }))}>
                                                <option value="">All Batches</option>
                                                {batches.map(b => <option key={b} value={b}>{b}</option>)}
                                            </select>
                                        </div>
                                        <div>
                                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Course</label>
                                            <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                                value={regFilters.course} onChange={handleRegCourseChange} disabled={!regFilters.college}>
                                                <option value="">All Courses</option>
                                                {regCourses.map(c => <option key={c} value={c}>{c}</option>)}
                                            </select>
                                        </div>
                                        <div>
                                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Branch</label>
                                            <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                                value={regFilters.branch} onChange={e => setRegFilters(f => ({ ...f, branch: e.target.value }))} disabled={!regFilters.course}>
                                                <option value="">All Branches</option>
                                                {regBranches.map(b => <option key={b} value={b}>{b}</option>)}
                                            </select>
                                        </div>
                                    </div>
                                    <div className="flex gap-2 items-center xl:w-auto w-full">
                                        <div className="relative flex-1 xl:w-60">
                                            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                                            <input type="text" value={regSearchTerm}
                                                onChange={e => setRegSearchTerm(e.target.value)}
                                                onKeyDown={e => e.key === 'Enter' && fetchRegisterRequests()}
                                                placeholder="Name / Adm No / Pin..."
                                                className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full pl-8 p-2.5" />
                                        </div>
                                        <button onClick={fetchRegisterRequests} disabled={regLoading}
                                            className="flex items-center gap-1.5 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg transition shadow-sm disabled:opacity-60 cursor-pointer shrink-0">
                                            <Filter size={13} /> {regLoading ? 'Loading...' : 'Search'}
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Table */}
                            <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                                {regLoading ? (
                                    <div className="text-center py-16 text-slate-400 italic text-sm">Loading...</div>
                                ) : regRequests.length === 0 ? (
                                    <div className="text-center py-16 text-slate-400 text-sm">No records found for the selected filters.</div>
                                ) : (
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-xs">
                                            <thead>
                                                <tr className="bg-slate-50 text-slate-500 text-[10px] uppercase border-b border-slate-200">
                                                    <th className="px-4 py-3 text-left">Student</th>
                                                    <th className="px-4 py-3 text-left">College / Course</th>
                                                    <th className="px-4 py-3 text-left">Batch</th>
                                                    <th className="px-4 py-3 text-center">Quota</th>
                                                    <th className="px-4 py-3 text-center">Entries</th>
                                                    <th className="px-4 py-3 text-right">Total (₹)</th>
                                                    <th className="px-4 py-3 text-center">Status</th>
                                                    <th className="px-4 py-3 text-center">Date</th>
                                                    <th className="px-4 py-3 text-center">Actions</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {regRequests.map(req => {
                                                    const isExpanded = regExpandedId === req._id;
                                                    const total = (req.concessions || []).reduce((s, c) => s + Number(c.amount ?? 0), 0);
                                                    const concessions = req.concessions || [];
                                                    const years = [...new Set(concessions.map(c => Number(c.studentYear)))].sort((a, b) => a - b);
                                                    const byHead = {};
                                                    concessions.forEach(c => {
                                                        const resolved = resolveFeeHeadDisplay(c);
                                                        const k = resolved.feeHeadId || normalizeFeeHeadId(c.feeHeadId);
                                                        if (!byHead[k]) {
                                                            byHead[k] = {
                                                                name: resolved.name,
                                                                code: resolved.code,
                                                                type: c.concessionType,
                                                                years: {}
                                                            };
                                                        }
                                                        byHead[k].years[Number(c.studentYear)] = Number(c.amount ?? 0);
                                                        byHead[k].type = c.concessionType;
                                                        byHead[k].name = resolved.name;
                                                        byHead[k].code = resolved.code;
                                                    });
                                                    const getYrSfx = yr => yr === 1 ? '1st' : yr === 2 ? '2nd' : yr === 3 ? '3rd' : `${yr}th`;
                                                    const fmt = n => Number(n ?? 0).toLocaleString('en-IN');
                                                    const dateStr = new Date(req.createdAt).toLocaleString('en-IN', {
                                                        day: '2-digit', month: 'short', year: 'numeric',
                                                        hour: '2-digit', minute: '2-digit', hour12: true
                                                    });
                                                    return (
                                                        <React.Fragment key={req._id}>
                                                            <tr onClick={() => setRegExpandedId(prev => prev === req._id ? null : req._id)}
                                                                className={`border-b border-slate-100 hover:bg-blue-50/40 cursor-pointer transition ${isExpanded ? 'bg-blue-50/30' : ''}`}>
                                                                <td className="px-4 py-3">
                                                                    <div className="font-bold text-slate-900">{req.studentName}</div>
                                                                    <div className="text-[10px] text-slate-500 mt-0.5">
                                                                        Adm: {req.admissionNumber}{req.pinNo ? ` · Pin: ${req.pinNo}` : ''}
                                                                    </div>
                                                                </td>
                                                                <td className="px-4 py-3 text-slate-700">
                                                                    <div className="font-semibold">{req.college}</div>
                                                                    <div className="text-[10px] text-slate-500">{req.course} — {req.branch}</div>
                                                                </td>
                                                                <td className="px-4 py-3 font-semibold text-slate-800">{req.batch}</td>
                                                                <td className="px-4 py-3 text-center">
                                                                    <span className="bg-purple-100 text-purple-800 px-2 py-0.5 rounded font-bold uppercase text-[10px]">
                                                                        {req.category || req.studentQuota || '—'}
                                                                    </span>
                                                                </td>
                                                                <td className="px-4 py-3 text-center font-bold text-slate-800">{concessions.length}</td>
                                                                <td className="px-4 py-3 text-right font-extrabold text-slate-900">₹{fmt(total)}</td>
                                                                <td className="px-4 py-3 text-center"><StatusBadge status={req.status} /></td>
                                                                <td className="px-4 py-3 text-center text-slate-500 whitespace-nowrap text-[10px]">{dateStr}</td>
                                                                <td className="px-4 py-3 text-center" onClick={e => e.stopPropagation()}>
                                                                    <div className="flex items-center justify-center gap-1">
                                                                        <button onClick={() => setRegExpandedId(prev => prev === req._id ? null : req._id)}
                                                                            title={isExpanded ? 'Collapse' : 'View Details'}
                                                                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 transition cursor-pointer">
                                                                            {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                                                        </button>
                                                                        <button onClick={e => handleRegPrintSingle(req, e)}
                                                                            disabled={regPrintSingleBusy === req._id}
                                                                            title="Print this student"
                                                                            className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50 transition disabled:opacity-50 cursor-pointer">
                                                                            <Printer size={14} />
                                                                        </button>
                                                                    </div>
                                                                </td>
                                                            </tr>

                                                            {/* ── Inline expanded detail ── */}
                                                            {isExpanded && (
                                                                <tr>
                                                                    <td colSpan={9} className="p-0">
                                                                        <div className="bg-slate-50 border-t border-slate-200 px-6 py-4">
                                                                            {/* Concession table */}
                                                                            <div className="overflow-x-auto rounded-xl border border-slate-200 shadow-sm">
                                                                                <table className="w-full text-xs border-collapse">
                                                                                    <thead>
                                                                                        <tr className="bg-slate-100 text-slate-500 text-[10px] uppercase">
                                                                                            <th className="px-3 py-2 text-left font-bold">Fee Component</th>
                                                                                            <th className="px-3 py-2 text-left font-bold">Code</th>
                                                                                            <th className="px-3 py-2 text-center font-bold">Type</th>
                                                                                            {years.map(yr => (
                                                                                                <th key={yr} className="px-3 py-2 text-right font-bold">{getYrSfx(yr)} Yr (₹)</th>
                                                                                            ))}
                                                                                            <th className="px-3 py-2 text-right font-bold">Total (₹)</th>
                                                                                        </tr>
                                                                                    </thead>
                                                                                    <tbody className="divide-y divide-slate-100">
                                                                                        {Object.entries(byHead).map(([fhId, row], idx) => {
                                                                                            const rowTotal = Object.values(row.years).reduce((s, v) => s + v, 0);
                                                                                            return (
                                                                                                <tr key={fhId} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/60'}>
                                                                                                    <td className="px-3 py-2 font-semibold text-slate-800">{row.name}</td>
                                                                                                    <td className="px-3 py-2 font-mono text-[10px] text-slate-500">{row.code || '—'}</td>
                                                                                                    <td className="px-3 py-2 text-center">
                                                                                                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${row.type === 'REVISED' ? 'bg-emerald-50 text-emerald-700 border-emerald-100' : 'bg-amber-50 text-amber-700 border-amber-100'}`}>
                                                                                                            {row.type}
                                                                                                        </span>
                                                                                                    </td>
                                                                                                    {years.map(yr => (
                                                                                                        <td key={yr} className="px-3 py-2 text-right font-bold text-slate-900">
                                                                                                            {row.years[yr] !== undefined ? `₹${fmt(row.years[yr])}` : <span className="text-slate-300 font-normal">—</span>}
                                                                                                        </td>
                                                                                                    ))}
                                                                                                    <td className="px-3 py-2 text-right font-extrabold text-slate-900">₹{fmt(rowTotal)}</td>
                                                                                                </tr>
                                                                                            );
                                                                                        })}
                                                                                    </tbody>
                                                                                </table>
                                                                            </div>
                                                                        </div>
                                                                    </td>
                                                                </tr>
                                                            )}
                                                        </React.Fragment>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* ══════════════════════════════════════════════════
                        BULK LOAD TAB
                    ══════════════════════════════════════════════════ */}
                    {activeTab === 'bulk' && canBulk && (
                        <div className="space-y-4 animate-fadeIn">

                            {/* Config bar */}
                            <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 space-y-4">
                                <h3 className="text-sm font-bold text-slate-700">Configure Bulk Load</h3>

                                {/* Filters row */}
                                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                                    <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">College</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={filters.college} onChange={e => {
                                                const college = e.target.value;
                                                setFilters({ college, course: '', branch: '', batch: filters.batch });
                                                setCourses(college ? Object.keys(metadata[college] || {}) : []);
                                                setBranches([]);
                                            }}>
                                            <option value="">Select College</option>
                                            {colleges.map(c => <option key={c} value={c}>{c}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Batch</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={filters.batch} onChange={e => setFilters(f => ({ ...f, batch: e.target.value }))}>
                                            <option value="">Select Batch</option>
                                            {(isBulkBatchRestricted ? batches.filter(b => userAllowedBatches.includes(b)) : batches).map(b => <option key={b} value={b}>{b}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Course</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={filters.course} onChange={e => {
                                                const course = e.target.value;
                                                setFilters(f => ({ ...f, course, branch: '' }));
                                                if (course && filters.college) setBranches(metadata[filters.college][course]?.branches || []);
                                                else setBranches([]);
                                            }} disabled={!filters.college}>
                                            <option value="">Select Course</option>
                                            {courses.map(c => <option key={c} value={c}>{c}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Branch</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={filters.branch} onChange={e => setFilters(f => ({ ...f, branch: e.target.value }))} disabled={!filters.course}>
                                            <option value="">Select Branch</option>
                                            {branches.map(b => <option key={b} value={b}>{b}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Quota</label>
                                        <select className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5"
                                            value={bulkQuotaFilter} onChange={e => setBulkQuotaFilter(e.target.value)}>
                                            <option value="">Select Quota</option>
                                            {quotaOptions.map(q => <option key={q} value={q}>{q}</option>)}
                                        </select>
                                    </div>
                                    {/* Fee head picker */}
                                    <div ref={bulkHeadDropRef}>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Fee Head Columns</label>
                                        <div className="relative">
                                            <button type="button" onClick={() => setBulkHeadDropOpen(v => !v)}
                                                className="w-full bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg p-2.5 text-left flex justify-between items-center cursor-pointer">
                                                <span>{bulkSelectedHeads.length ? `${bulkSelectedHeads.length} selected` : 'Select fee heads...'}</span>
                                                <ChevronDown size={14} className={`transition ${bulkHeadDropOpen ? 'rotate-180' : ''}`} />
                                            </button>
                                            {bulkHeadDropOpen && (
                                                <div className="absolute left-0 right-0 z-20 mt-1 w-full bg-white border border-slate-300 rounded-lg shadow-lg max-h-60 overflow-y-auto">
                                                    {feeHeads.map(fh => (
                                                        <label key={fh._id} className="flex items-center gap-2 px-3 py-2 hover:bg-slate-50 cursor-pointer text-xs">
                                                            <input type="checkbox"
                                                                checked={bulkSelectedHeads.includes(fh._id)}
                                                                onChange={e => {
                                                                    if (e.target.checked) setBulkSelectedHeads(prev => [...prev, fh._id]);
                                                                    else setBulkSelectedHeads(prev => prev.filter(id => id !== fh._id));
                                                                }}
                                                                className="rounded border-slate-300"
                                                            />
                                                            <span className="font-semibold">{fh.name}</span>
                                                            {fh.code && <span className="text-slate-400">({fh.code})</span>}
                                                        </label>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                {bulkSelectedHeads.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 mt-2">
                                        {bulkSelectedHeads.map(fhId => {
                                            const fh = feeHeads.find(h => h._id === fhId);
                                            if (!fh) return null;
                                            return (
                                                <span key={fhId} className="inline-flex items-center gap-1 bg-blue-50 text-blue-700 border border-blue-100 px-2 py-0.5 rounded text-[10px] font-bold">
                                                    <span>{fh.name}</span>
                                                    <button type="button" onClick={() => setBulkSelectedHeads(prev => prev.filter(id => id !== fhId))}
                                                        className="hover:text-blue-950 hover:bg-blue-100 p-0.5 rounded cursor-pointer transition">
                                                        <X size={10} />
                                                    </button>
                                                </span>
                                            );
                                        })}
                                    </div>
                                )}

                                {/* Load button */}
                                <div className="flex items-center gap-3">
                                    <button onClick={handleBulkLoad}
                                        disabled={loading || !filters.college || !filters.course || !filters.branch || !filters.batch || !bulkQuotaFilter || bulkSelectedHeads.length === 0}
                                        className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg transition shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center gap-2">
                                        {loading ? <><span className="animate-spin h-3 w-3 border-2 border-white border-t-transparent rounded-full"></span> Loading...</> : <><Search size={14} /> Load Students</>}
                                    </button>
                                    {bulkSelectedHeads.length > 0 && (
                                        <button onClick={() => { setBulkSelectedHeads([]); setBulkStudents([]); setBulkAmounts({}); setBulkConcTypes({}); setBulkLoaded(false); setBulkSuccess(''); setBulkError(''); setBulkQuotaFilter(''); }}
                                            className="px-3 py-2.5 text-xs text-slate-500 hover:text-slate-700 cursor-pointer">
                                            Clear All
                                        </button>
                                    )}
                                </div>

                                {bulkError && <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{bulkError}</div>}
                                {bulkSuccess && <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{bulkSuccess}</div>}
                            </div>

                            {/* Editable grid */}
                            {bulkLoaded && bulkStudents.length > 0 && (() => {
                                const numYears = courseYears[filters.course] || 4;
                                const selectedFeeHeadObjs = bulkSelectedHeads.map(id => feeHeads.find(fh => fh._id === id)).filter(Boolean);

                                const sortedBulkStudents = [...bulkStudents].sort((a, b) => {
                                    if (!bulkSortField) return 0;
                                    let valA = a[bulkSortField] || '';
                                    let valB = b[bulkSortField] || '';
                                    if (typeof valA === 'string') {
                                        return bulkSortDir === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
                                    }
                                    return bulkSortDir === 'asc' ? (valA > valB ? 1 : -1) : (valB > valA ? 1 : -1);
                                });
                                return (
                                    <div className="bg-white border border-slate-200 rounded-xl shadow-sm">
                                        <div className="p-4 border-b border-slate-200 flex justify-between items-center">
                                            <h3 className="text-sm font-bold text-slate-700">{sortedBulkStudents.length} Students × {numYears} Years × {selectedFeeHeadObjs.length} Fee Heads{bulkQuotaFilter ? <span className="ml-2 text-[10px] font-bold bg-purple-100 text-purple-700 border border-purple-200 rounded px-2 py-0.5 uppercase">{bulkQuotaFilter} Quota</span> : null}</h3>
                                        </div>
                                        <div className="overflow-auto max-h-[70vh]">
                                            <table className="w-full text-xs border-collapse">
                                                <thead className="sticky top-0 z-10">
                                                    <tr className="bg-slate-100">
                                                        <th className="px-3 py-2 text-left font-bold text-slate-600 border border-slate-300 whitespace-nowrap">S.No</th>
                                                        <th className="px-3 py-2 text-left font-bold text-slate-600 border border-slate-300 whitespace-nowrap min-w-[160px] cursor-pointer hover:bg-slate-200 select-none"
                                                            onClick={() => {
                                                                const dir = (bulkSortField === 'student_name' && bulkSortDir === 'asc') ? 'desc' : 'asc';
                                                                setBulkSortField('student_name');
                                                                setBulkSortDir(dir);
                                                            }}>
                                                            <div className="flex items-center gap-1">
                                                                <span>Student Name</span>
                                                                {bulkSortField === 'student_name' ? (
                                                                    bulkSortDir === 'asc' ? <ChevronUp size={12} /> : <ChevronDown size={12} />
                                                                ) : (
                                                                    <span className="text-slate-300">↕</span>
                                                                )}
                                                            </div>
                                                        </th>
                                                        <th className="px-3 py-2 text-left font-bold text-slate-600 border border-slate-300 whitespace-nowrap cursor-pointer hover:bg-slate-200 select-none"
                                                            onClick={() => {
                                                                const dir = (bulkSortField === 'admission_number' && bulkSortDir === 'asc') ? 'desc' : 'asc';
                                                                setBulkSortField('admission_number');
                                                                setBulkSortDir(dir);
                                                            }}>
                                                            <div className="flex items-center gap-1">
                                                                <span>Adm No</span>
                                                                {bulkSortField === 'admission_number' ? (
                                                                    bulkSortDir === 'asc' ? <ChevronUp size={12} /> : <ChevronDown size={12} />
                                                                ) : (
                                                                    <span className="text-slate-300">↕</span>
                                                                )}
                                                            </div>
                                                        </th>
                                                        <th className="px-3 py-2 text-left font-bold text-slate-600 border border-slate-300 whitespace-nowrap cursor-pointer hover:bg-slate-200 select-none"
                                                            onClick={() => {
                                                                const dir = (bulkSortField === 'pin_no' && bulkSortDir === 'asc') ? 'desc' : 'asc';
                                                                setBulkSortField('pin_no');
                                                                setBulkSortDir(dir);
                                                            }}>
                                                            <div className="flex items-center gap-1">
                                                                <span>PIN</span>
                                                                {bulkSortField === 'pin_no' ? (
                                                                    bulkSortDir === 'asc' ? <ChevronUp size={12} /> : <ChevronDown size={12} />
                                                                ) : (
                                                                    <span className="text-slate-300">↕</span>
                                                                )}
                                                            </div>
                                                        </th>
                                                        <th className="px-3 py-2 text-center font-bold text-slate-600 border border-slate-300 whitespace-nowrap">Year</th>
                                                        <th className="px-3 py-2 text-left font-bold text-slate-600 border border-slate-300 whitespace-nowrap min-w-[150px]">Year Remarks</th>
                                                        {selectedFeeHeadObjs.map(fh => (
                                                            <th key={fh._id} className="px-3 py-2 text-center font-bold text-slate-600 border border-slate-300 whitespace-nowrap min-w-[220px]">
                                                                <div>{fh.name}</div>
                                                                <div className="mt-1 flex flex-row gap-1 justify-center items-center">
                                                                    <select
                                                                        disabled={!canBulkWrite}
                                                                        className="text-[9px] bg-slate-50 border border-slate-300 rounded px-1 py-0.5 cursor-pointer font-medium w-full max-w-[110px] disabled:opacity-50 disabled:cursor-not-allowed"
                                                                        value={bulkConcTypes[`_global_${fh._id}`] || 'REVISED'}
                                                                        onChange={e => {
                                                                            const type = e.target.value;
                                                                            setBulkConcTypes(prev => {
                                                                                const next = { ...prev, [`_global_${fh._id}`]: type };
                                                                                bulkStudents.forEach(s => { next[`${s.admission_number}_${fh._id}`] = type; });
                                                                                return next;
                                                                            });
                                                                        }}>
                                                                        <option value="REVISED">Revised</option>
                                                                        <option value="CONCESSION">Concession</option>
                                                                    </select>
                                                                    <select
                                                                        disabled={!canBulkWrite}
                                                                        className="text-[9px] bg-slate-50 border border-slate-300 rounded px-1 py-0.5 cursor-pointer font-medium w-full max-w-[110px] disabled:opacity-50 disabled:cursor-not-allowed"
                                                                        value={bulkApplyMode[fh._id] || 'single'}
                                                                        onChange={e => {
                                                                            const mode = e.target.value;
                                                                            setBulkApplyMode(prev => ({ ...prev, [fh._id]: mode }));
                                                                        }}>
                                                                        <option value="single">Cell Only</option>
                                                                        <option value="student">Apply to Student (All Years)</option>
                                                                        <option value="year">Apply to Year (All)</option>
                                                                        <option value="all">Apply to All Years (All)</option>
                                                                    </select>
                                                                </div>
                                                            </th>
                                                        ))}
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {sortedBulkStudents.map((s, sIdx) => (
                                                        Array.from({ length: numYears }, (_, yrIdx) => {
                                                            const yr = yrIdx + 1;
                                                            return (
                                                                <tr key={`${s.admission_number}_${yr}`} className={sIdx % 2 === 0 ? 'bg-white' : 'bg-slate-50'}>
                                                                    {yrIdx === 0 && (
                                                                        <>
                                                                            <td className="px-3 py-2 border border-slate-200 text-center font-bold text-slate-500" rowSpan={numYears}>{sIdx + 1}</td>
                                                                            <td className="px-3 py-2 border border-slate-200 font-semibold text-slate-800" rowSpan={numYears}>
                                                                                <div>{s.student_name}</div>
                                                                                {s.student_status && (
                                                                                    <div className="mt-1">
                                                                                        <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                                                                                            ['active', 'regular'].includes(String(s.student_status).toLowerCase())
                                                                                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                                                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                                                                                        }`}>
                                                                                            {s.student_status}
                                                                                        </span>
                                                                                    </div>
                                                                                )}
                                                                            </td>
                                                                            <td className="px-3 py-2 border border-slate-200 text-slate-600 font-mono" rowSpan={numYears}>{s.admission_number}</td>
                                                                            <td className="px-3 py-2 border border-slate-200 text-slate-600 font-mono" rowSpan={numYears}>{s.pin_no || '-'}</td>
                                                                        </>
                                                                    )}
                                                                    <td className="px-3 py-2 border border-slate-200 text-center font-bold text-slate-600">{yr === 1 ? '1st' : yr === 2 ? '2nd' : yr === 3 ? '3rd' : `${yr}th`} Yr</td>
                                                                    <td className="px-1 py-1 border border-slate-200">
                                                                        {(() => {
                                                                            const remKey = `${s.admission_number}_${yr}`;
                                                                            const isRemEdited = String(bulkRemarks[remKey] || '') !== String(bulkInitialRemarks[remKey] || '');
                                                                            return (
                                                                                <input
                                                                                    type="text"
                                                                                    placeholder="Remarks"
                                                                                    disabled={!canBulkWrite}
                                                                                    className={`w-full px-2 py-1.5 text-xs border rounded focus:ring-1 focus:ring-blue-400 focus:border-blue-400 outline-none transition disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed ${isRemEdited ? 'bg-blue-50 border-blue-400 ring-1 ring-blue-300 text-blue-900 font-medium' : 'border-slate-200'}`}
                                                                                    value={bulkRemarks[remKey] || ''}
                                                                                    onChange={e => {
                                                                                        const val = e.target.value;
                                                                                        setBulkRemarks(prev => ({
                                                                                            ...prev,
                                                                                            [remKey]: val
                                                                                        }));
                                                                                    }}
                                                                                />
                                                                            );
                                                                        })()}
                                                                    </td>
                                                                    {selectedFeeHeadObjs.map(fh => {
                                                                        const cellKey = `${s.admission_number}_${yr}_${fh._id}`;
                                                                        const typeKey = `${s.admission_number}_${fh._id}`;
                                                                        const isApprovedCell = bulkApprovedCells.has(cellKey);
                                                                        const isAmtEdited = !isApprovedCell && (
                                                                            String(bulkAmounts[cellKey] ?? '').trim() !== String(bulkInitialAmounts[cellKey] ?? '').trim()
                                                                            || (bulkInitialAmounts[cellKey] !== undefined && (bulkConcTypes[typeKey] || 'REVISED') !== (bulkInitialTypes[typeKey] || 'REVISED'))
                                                                        );
                                                                        return (
                                                                            <td key={cellKey} className={`px-1 py-1 border border-slate-200 ${isAmtEdited ? 'bg-blue-50/40' : ''}`}>
                                                                                <input
                                                                                    type="number"
                                                                                    min="0"
                                                                                    disabled={isApprovedCell || !canBulkWrite}
                                                                                    title={isApprovedCell ? 'Approved amount cannot be edited' : (!canBulkWrite ? 'Read-only access' : '')}
                                                                                    className={`w-full px-2 py-1.5 text-xs text-right border rounded outline-none transition ${(isApprovedCell || !canBulkWrite) ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed font-semibold' : isAmtEdited ? 'bg-blue-50 border-blue-400 ring-1 ring-blue-300 font-bold text-blue-900 focus:ring-1 focus:ring-blue-400 focus:border-blue-400' : 'border-slate-200 focus:ring-1 focus:ring-blue-400 focus:border-blue-400'}`}
                                                                                    placeholder="—"
                                                                                    value={bulkAmounts[cellKey] ?? ''}
                                                                                    onChange={e => handleBulkAmountChange(s.admission_number, yr, fh._id, e.target.value)}
                                                                                    onWheel={e => e.target.blur()}
                                                                                />
                                                                            </td>
                                                                        );
                                                                    })}
                                                                </tr>
                                                            );
                                                        })
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>

                                        {/* Save bar */}
                                        <div className="p-4 border-t border-slate-200 flex items-center justify-between sticky bottom-0 bg-white rounded-b-xl">
                                            <span className="text-xs text-slate-500">{bulkQuotaFilter ? `${bulkQuotaFilter} quota` : ''}</span>
                                            {canBulkWrite ? (
                                                <button onClick={handleBulkSaveAll} disabled={bulkSaving}
                                                    className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center gap-2">
                                                    {bulkSaving ? (
                                                        <><span className="animate-spin h-3 w-3 border-2 border-white border-t-transparent rounded-full"></span> {isSuperAdmin ? 'Saving...' : 'Submitting...'}</>
                                                    ) : isSuperAdmin ? (
                                                        <><Save size={14} /> Save All</>
                                                    ) : (
                                                        <><Send size={14} /> Submit Request</>
                                                    )}
                                                </button>
                                            ) : (
                                                <span className="text-xs font-semibold text-slate-400 italic">Read-only access</span>
                                            )}
                                        </div>
                                    </div>
                                );
                            })()}

                            {bulkLoaded && bulkStudents.length === 0 && (
                                <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-12 text-center">
                                    <User size={40} className="mx-auto text-slate-300 mb-3" />
                                    <p className="text-sm text-slate-500">No students found matching the selected filters.</p>
                                </div>
                            )}

                            {/* Bulk confirmation popup */}
                            {bulkConfirmPayload && (
                                <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
                                    <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
                                        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                                            <div>
                                                <h3 className="text-sm font-black text-slate-900">
                                                    {isSuperAdmin ? 'Confirm Bulk Save' : 'Confirm Bulk Request Submission'}
                                                </h3>
                                                <p className="text-xs text-slate-500 mt-0.5">
                                                    {bulkConfirmPayload.length} edited {bulkConfirmPayload.length === 1 ? 'student' : 'students'} will be {isSuperAdmin ? 'saved directly' : 'submitted as a single request for approval'}.
                                                </p>
                                            </div>
                                            <button onClick={() => setBulkConfirmPayload(null)} disabled={bulkSaving}
                                                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition">
                                                <X size={16} />
                                            </button>
                                        </div>

                                        <div className="flex-1 overflow-y-auto p-4">
                                            <table className="w-full text-xs border border-slate-200 rounded-lg overflow-hidden">
                                                <thead>
                                                    <tr className="bg-slate-50 text-slate-500 text-[10px] uppercase border-b border-slate-200">
                                                        <th className="px-3 py-2 text-left">Student</th>
                                                        <th className="px-3 py-2 text-left">Fee Head / Year</th>
                                                        <th className="px-3 py-2 text-center">Type</th>
                                                        <th className="px-3 py-2 text-right">Amount</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-slate-100">
                                                    {bulkConfirmPayload.map((st, sIdx) => (
                                                        st.concessions.map((c, cIdx) => (
                                                            <tr key={`${st.admissionNumber}_${sIdx}_${cIdx}`} className="hover:bg-slate-50/70">
                                                                {cIdx === 0 && (
                                                                    <td rowSpan={st.concessions.length} className="px-3 py-2 align-top">
                                                                        <div className="font-bold text-slate-900">{st.studentName}</div>
                                                                        <div className="text-[10px] text-slate-500">Adm: {st.admissionNumber}{st.pinNo ? ` · Pin: ${st.pinNo}` : ''}</div>
                                                                    </td>
                                                                )}
                                                                <td className="px-3 py-2 text-slate-700 font-medium">
                                                                    {c.feeHeadName || c.feeHeadCode} · <span className="text-slate-500">Yr {c.studentYear}</span>
                                                                </td>
                                                                <td className="px-3 py-2 text-center">
                                                                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${c.concessionType === 'CONCESSION' ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-700'}`}>
                                                                        {c.concessionType}
                                                                    </span>
                                                                </td>
                                                                <td className="px-3 py-2 text-right font-bold text-slate-900">
                                                                    {c.previousAmount !== null && c.previousAmount !== c.amount && (
                                                                        <span className="text-[10px] text-slate-400 line-through mr-1.5">₹{Number(c.previousAmount).toLocaleString('en-IN')}</span>
                                                                    )}
                                                                    ₹{Number(c.amount).toLocaleString('en-IN')}
                                                                </td>
                                                            </tr>
                                                        ))
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>

                                        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
                                            <button type="button" onClick={() => setBulkConfirmPayload(null)} disabled={bulkSaving}
                                                className="px-3.5 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition">
                                                Cancel
                                            </button>
                                            <button type="button" onClick={handleConfirmBulkSave} disabled={bulkSaving}
                                                className="px-4 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition disabled:opacity-50 flex items-center gap-1.5 shadow-sm">
                                                {bulkSaving ? (
                                                    <><span className="animate-spin h-3 w-3 border-2 border-white border-t-transparent rounded-full"></span> {isSuperAdmin ? 'Saving...' : 'Submitting...'}</>
                                                ) : (
                                                    <><Check size={14} /> {isSuperAdmin ? `Confirm & Save (${bulkConfirmPayload.length})` : `Confirm & Submit (${bulkConfirmPayload.length})`}</>
                                                )}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                </main>
            </div>
        </div>
    );
};

export default OverallConcession;
