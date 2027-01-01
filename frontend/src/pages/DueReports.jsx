import React, { useState, useEffect } from 'react';
import Sidebar from './Sidebar';
import api from '../lib/api';
import { Filter, Download, ArrowRight, DollarSign, Search, ChevronLeft, ChevronRight, FileText, Printer, X, Users, BookOpen, Percent, Wallet, AlertCircle, Clock, Building2, RefreshCw } from 'lucide-react';
import * as XLSX from 'xlsx-js-style';
import { useCampuses, getCollegeNamesForCampuses } from '../hooks/useCampuses';
import { printHtmlDocument } from '../utils/printService';

const MultiSelectDropdown = ({ label, options, selectedValues, onChange, disabled }) => {
    const [isOpen, setIsOpen] = useState(false);
    const dropdownRef = React.useRef(null);

    const normalizedOptions = React.useMemo(() => (
        (options || []).map(opt => (
            typeof opt === 'string'
                ? { value: opt, label: opt }
                : { value: String(opt.value), label: opt.label || String(opt.value) }
        ))
    ), [options]);

    const optionValues = normalizedOptions.map(o => o.value);

    React.useEffect(() => {
        const handleClickOutside = (event) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const toggleOption = (val) => {
        if (selectedValues.includes(val)) {
            onChange(selectedValues.filter(x => x !== val));
        } else {
            onChange([...selectedValues, val]);
        }
    };

    const toggleAll = () => {
        if (selectedValues.length === optionValues.length) {
            onChange([]);
        } else {
            onChange([...optionValues]);
        }
    };

    return (
        <div className="relative w-full text-left" ref={dropdownRef}>
            <label className="text-[11px] font-bold text-gray-600 block mb-1 uppercase tracking-wider">{label}</label>
            <button
                type="button"
                disabled={disabled}
                onClick={() => setIsOpen(!isOpen)}
                className="w-full bg-gray-50 border border-gray-300 text-gray-900 text-xs rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 block p-2.5 font-semibold flex justify-between items-center disabled:opacity-50 disabled:cursor-not-allowed"
            >
                <span className="truncate">
                    {selectedValues.length === 0 
                        ? `Select ${label}` 
                        : selectedValues.length === optionValues.length && optionValues.length > 0
                        ? (label.toLowerCase().endsWith('status') ? `All ${label}es` : `All ${label}s`) 
                        : `${selectedValues.length} Selected`}
                </span>
                <span className="ml-2 text-gray-500 text-[10px]">▼</span>
            </button>

            {isOpen && (
                <div className="absolute z-30 mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg max-h-60 overflow-y-auto p-2 space-y-1">
                    {normalizedOptions.length > 0 ? (
                        <>
                            <label className="flex items-center gap-2 px-2 py-1.5 hover:bg-gray-100 rounded cursor-pointer select-none font-bold text-[11px] border-b border-gray-100 pb-2">
                                <input
                                    type="checkbox"
                                    checked={selectedValues.length === optionValues.length && optionValues.length > 0}
                                    onChange={toggleAll}
                                    className="w-3.5 h-3.5 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
                                />
                                <span>Select All</span>
                            </label>
                            {normalizedOptions.map(opt => {
                                const isChecked = selectedValues.includes(opt.value);
                                return (
                                    <label key={opt.value} className="flex items-center gap-2 px-2 py-1.5 hover:bg-gray-100 rounded cursor-pointer select-none text-[11px] font-medium text-gray-700">
                                        <input
                                            type="checkbox"
                                            checked={isChecked}
                                            onChange={() => toggleOption(opt.value)}
                                            className="w-3.5 h-3.5 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
                                        />
                                        <span>{opt.label}</span>
                                    </label>
                                );
                            })}
                        </>
                    ) : (
                        <div className="text-[11px] text-gray-400 p-2 italic text-center">No options available</div>
                    )}
                </div>
            )}
        </div>
    );
};

const DueReports = () => {
    const [metadata, setMetadata] = useState({});
    const [colleges, setColleges] = useState([]);
    const [courses, setCourses] = useState([]);
    const [branches, setBranches] = useState([]);
    const [batches, setBatches] = useState([]);
    const [quotas, setQuotas] = useState([]);
    const [academicYears, setAcademicYears] = useState([]);
    const [currentAcademicYear, setCurrentAcademicYear] = useState('');
    const [studentStatuses, setStudentStatuses] = useState([]);
    const [feeHeads, setFeeHeads] = useState([]);
    const [selectedFeeHeadIds, setSelectedFeeHeadIds] = useState([]);

    // Generate Academic Years (current year ± 6 years)
    const generateAcademicYears = () => {
        const currentYear = new Date().getFullYear();
        const years = [];
        
        // Start from 6 years before current year
        for (let i = currentYear - 6; i <= currentYear + 6; i++) {
            years.push(`${i}-${i + 1}`);
        }
        
        return years.sort((a, b) => {
            const yearA = parseInt(a.split('-')[0]);
            const yearB = parseInt(b.split('-')[0]);
            return yearB - yearA; // Descending order (latest first)
        });
    };

    // Get current academic year
    const getCurrentAcademicYear = () => {
        const now = new Date();
        const currentYear = now.getFullYear();
        const month = now.getMonth(); // 0-11
        
        // If current month is June or later, the academic year started this year
        // If current month is May or earlier, the academic year started last year
        if (month >= 5) { // June onwards (month 5 onwards)
            return `${currentYear}-${currentYear + 1}`;
        } else {
            return `${currentYear - 1}-${currentYear}`;
        }
    };

    // Filters
    const [filters, setFilters] = useState({
        campusId: 'all',
        college: '',
        course: '',
        branch: [],
        batch: '',
        quota: [],
        year: '',
        studentStatus: ['Regular']
    });
    const [sortField, setSortField] = useState('pin_no');
    const [sortDir, setSortDir] = useState('asc');
    
    const [courseYears, setCourseYears] = useState({});
    const [availableYears, setAvailableYears] = useState([]);

    // Top filters
    const [topFilters, setTopFilters] = useState({
        campusId: 'all',
        batch: ''
    });

    const { campuses } = useCampuses();

    const [reportData, setReportData] = useState([]);
    const [loading, setLoading] = useState(false);
    const [hasSearched, setHasSearched] = useState(false);

    const [searchTerm, setSearchTerm] = useState('');
    const [currentPage, setCurrentPage] = useState(1);
    const [itemsPerPage, setItemsPerPage] = useState(20);
    const [expandedRow, setExpandedRow] = useState(null);
    const [activeTab, setActiveTab] = useState('report');
    const [collegeDuesData, setCollegeDuesData] = useState([]);
    const [collegeDuesLoading, setCollegeDuesLoading] = useState(false);
    const [collegeSearchTerm, setCollegeSearchTerm] = useState('');
    const [excludeScholarship, setExcludeScholarship] = useState(true);
    const [reportMode, setReportMode] = useState('academicYear'); // 'academicYear' | 'batch'
    const [receiptSettings, setReceiptSettings] = useState(null);



    // Print Options Modal State
    const [showPrintModal, setShowPrintModal] = useState(false);
    const [includePrintDetails, setIncludePrintDetails] = useState(false);
    const [printGenerating, setPrintGenerating] = useState(false);

    const toggleRow = (admissionNumber) => {
        setExpandedRow(prev => prev === admissionNumber ? null : admissionNumber);
    };

    // Fetch Metadata on Load
    useEffect(() => {
        const fetchMetadata = async () => {
            try {
                const [metaRes, headsRes, settingsRes] = await Promise.all([
                    api.get('/students/metadata'),
                    api.get('/fee-heads?all=true'),
                    api.get('/settings').catch(() => ({ data: null }))
                ]);
                const response = metaRes;
                const meta = response.data.hierarchy || response.data;
                const batchList = response.data.batches || [];
                const quotaList = response.data.quotas || response.data.categories || [];
                const courseYearsData = response.data.courseYears || {};
                const statusList = response.data.statuses || ['Regular', 'Detached', 'Discontinued', 'Detained', 'Completed'];
                
                setMetadata(meta);
                setBatches(batchList);
                setQuotas(quotaList || []);
                setCourseYears(courseYearsData);
                setColleges(Object.keys(meta));
                setStudentStatuses(statusList);
                setFeeHeads(Array.isArray(headsRes.data) ? headsRes.data : []);
                if (settingsRes?.data) {
                    setReceiptSettings(settingsRes.data);
                }
                
                // Generate academic years on load
                const years = generateAcademicYears();
                setAcademicYears(years);
                
                // Set current academic year by default
                const currentYear = getCurrentAcademicYear();
                setCurrentAcademicYear(currentYear);
                setTopFilters(prev => ({ ...prev, batch: currentYear }));
                setFilters(prev => ({ ...prev, batch: currentYear }));
                
                console.log('Metadata loaded:', { batches: batchList, quotas: quotaList, courseYears: courseYearsData, currentAcademicYear: currentYear });
            } catch (error) {
                console.error('Error fetching metadata', error);
                // Generate academic years even if metadata fails
                const years = generateAcademicYears();
                setAcademicYears(years);
                const currentYear = getCurrentAcademicYear();
                setCurrentAcademicYear(currentYear);
                setTopFilters(prev => ({ ...prev, batch: currentYear }));
                setFilters(prev => ({ ...prev, batch: currentYear }));
            }
        };
        fetchMetadata();
    }, []);

    // Handle Dependable Dropdowns
    const handleTopCampusChange = (e) => {
        const campusId = e.target.value;
        setTopFilters({ campusId, batch: '' });
        setFilters({ campusId, college: '', course: '', branch: [], batch: topFilters.batch, quota: [], year: '', studentStatus: ['Regular'] });
        if (campusId === 'all') {
            setColleges(Object.keys(metadata));
        } else {
            const campusCollegeNames = getCollegeNamesForCampuses(campuses, [Number(campusId)]);
            setColleges(campusCollegeNames.filter((c) => metadata[c]));
        }
        setCourses([]);
        setBranches([]);
        setAvailableYears([]);
    };

    const handleReportModeChange = (mode) => {
        if (mode === reportMode) return;
        setReportMode(mode);
        setReportData([]);
        setHasSearched(false);
        setExpandedRow(null);
        if (mode === 'batch') {
            const currentBatchVal = (filters.batch && !filters.batch.includes('-')) ? filters.batch : (batches[0] || '');
            setTopFilters(prev => ({ ...prev, batch: currentBatchVal }));
            setFilters(prev => ({ ...prev, batch: currentBatchVal, year: '' }));
        } else {
            const ayVal = currentAcademicYear || (academicYears[0] || '');
            const selectedYr = availableYears.includes(filters.year) ? filters.year : (availableYears[0] || '1st Year');
            setTopFilters(prev => ({ ...prev, batch: ayVal }));
            setFilters(prev => ({ ...prev, batch: ayVal, year: selectedYr }));
        }
    };

    const handleTopBatchChange = (e) => {
        const batch = e.target.value;
        setTopFilters({ ...topFilters, batch });
        setFilters({ ...filters, batch });
    };

    const handleBatchSelectChange = (e) => {
        const batch = e.target.value;
        setTopFilters({ ...topFilters, batch });
        setFilters({ ...filters, batch, year: '' });
    };

    const handleCampusChange = (e) => {
        const campusId = e.target.value;
        setFilters({ campusId, college: '', course: '', branch: [], batch: topFilters.batch, quota: [], year: '', studentStatus: ['Regular'] });
        if (campusId === 'all') {
            setColleges(Object.keys(metadata));
        } else {
            const campusCollegeNames = getCollegeNamesForCampuses(campuses, [Number(campusId)]);
            setColleges(campusCollegeNames.filter((c) => metadata[c]));
        }
        setCourses([]);
        setBranches([]);
        setAvailableYears([]);
    };

    const handleCollegeChange = (e) => {
        const college = e.target.value;
        setFilters({ ...filters, college, course: '', branch: [], quota: [], year: '' });
        setCourses(college ? Object.keys(metadata[college] || {}) : []);
        setBranches([]);
        setAvailableYears([]);
    };

    const getMaxYearsForCourseAndBranches = (college, course, selectedBranches = []) => {
        if (!college || !course) return 0;
        const courseData = metadata?.[college]?.[course];
        let maxYears = Number(courseData?.total_years || courseYears[course] || 0);

        if (courseData?.branchDetails) {
            if (Array.isArray(selectedBranches) && selectedBranches.length > 0) {
                const branchYears = selectedBranches
                    .map(b => Number(courseData.branchDetails[b]?.total_years || 0))
                    .filter(y => y > 0);
                if (branchYears.length > 0) {
                    maxYears = Math.max(...branchYears);
                }
            } else {
                const allBranchYears = Object.values(courseData.branchDetails)
                    .map(bd => Number(bd?.total_years || 0))
                    .filter(y => y > 0);
                if (allBranchYears.length > 0) {
                    maxYears = Math.max(maxYears, ...allBranchYears);
                }
            }
        }
        return maxYears > 0 ? Math.min(maxYears, 10) : 0;
    };

    const buildYearOptions = (maxYears) => {
        const count = maxYears > 0 ? maxYears : 4;
        const years = [];
        for (let i = 1; i <= count; i++) {
            const suffix = i === 1 ? 'st' : i === 2 ? 'nd' : i === 3 ? 'rd' : 'th';
            years.push(`${i}${suffix} Year`);
        }
        return years;
    };

    const handleCourseChange = (e) => {
        const course = e.target.value;
        const newFilters = { ...filters, course, branch: [], quota: [], year: '' };

        if (course && filters.college) {
            const courseData = metadata[filters.college]?.[course];
            setBranches(courseData?.branches || []);

            const maxYears = getMaxYearsForCourseAndBranches(filters.college, course, []);
            const years = buildYearOptions(maxYears);
            setAvailableYears(years);
            if (reportMode !== 'batch') {
                newFilters.year = years[0];
            }
        } else {
            setBranches([]);
            setAvailableYears([]);
        }
        setFilters(newFilters);
    };

    const handleBranchChange = (selectedBranches) => {
        const newFilters = { ...filters, branch: selectedBranches };
        if (filters.college && filters.course) {
            const maxYears = getMaxYearsForCourseAndBranches(filters.college, filters.course, selectedBranches);
            const years = buildYearOptions(maxYears);
            setAvailableYears(years);
            if (reportMode !== 'batch' && !years.includes(filters.year)) {
                newFilters.year = years[0] || '';
            }
        }
        setFilters(newFilters);
    };

    const fetchReport = async () => {
        // In Academic Year mode, ensure a year is selected
        if (reportMode !== 'batch' && !filters.year && availableYears.length > 0) {
            filters.year = availableYears[0];
        }

        // Validation: Must have core filters OR a search term
        // Required: college, course
        // Optional: branch, batch, year, quota
        const hasFilters = filters.college && filters.course;
        const hasSearch = searchTerm.trim().length > 0;

        if (!hasFilters && !hasSearch) {
            alert('Please select filters (College, Course) or enter a search term.');
            return;
        }

        setLoading(true);
        setHasSearched(true);
        setCurrentPage(1); // Reset page on new fetch
        try {
            const resolvedStatus = Array.isArray(filters.studentStatus)
                ? (filters.studentStatus.length === 0 || (studentStatuses.length > 0 && filters.studentStatus.length === studentStatuses.length)
                    ? 'all'
                    : filters.studentStatus.join(','))
                : (filters.studentStatus || 'Regular');

            const courseId = filters.college && filters.course
                ? metadata[filters.college]?.[filters.course]?.course_id
                : undefined;
            const collegeId = filters.college && filters.course
                ? metadata[filters.college]?.[filters.course]?.college_id
                : (filters.college ? metadata[filters.college]?.[Object.keys(metadata[filters.college] || {})[0]]?.college_id : undefined);

            const params = {
                college: filters.college,
                collegeId: collegeId || undefined,
                course: filters.course,
                courseId: courseId || undefined,
                branch: filters.branch.join(','),
                batch: filters.batch,
                year: reportMode === 'batch' ? '' : (Array.isArray(filters.year) ? filters.year.join(',') : (filters.year || '')),
                search: searchTerm,
                studentStatus: resolvedStatus,
                reportType: reportMode,
                ...(filters.campusId !== 'all' ? { campusId: filters.campusId } : {}),
                // Only add quota if a subset is selected (not empty and not ALL quotas selected)
                ...(filters.quota.length > 0 && filters.quota.length < quotas.length ? { quota: filters.quota.join(',') } : {})
            };
            
            const response = await api.get(`/reports/dues`, { params });
            setReportData(response.data);
        } catch (error) {
            console.error('Error fetching due report:', error);
            alert('Failed to fetch report');
        } finally {
            setLoading(false);
        }
    };

    const fetchCollegeDuesSummary = async () => {
        setCollegeDuesLoading(true);
        try {
            const resolvedStatus = (filters.studentStatus || []).includes('All') || (filters.studentStatus || []).length === 0
                ? 'all'
                : filters.studentStatus.join(',');
            const response = await api.get('/reports/college-dues-summary', {
                params: {
                    batch: topFilters.batch,
                    campusId: topFilters.campusId,
                    studentStatus: resolvedStatus
                }
            });
            setCollegeDuesData(Array.isArray(response.data) ? response.data : []);
        } catch (err) {
            console.error('Error fetching college dues summary:', err);
        } finally {
            setCollegeDuesLoading(false);
        }
    };

    useEffect(() => {
        if (activeTab === 'collegeWise') {
            fetchCollegeDuesSummary();
        }
    }, [activeTab, topFilters.batch, topFilters.campusId, filters.studentStatus]);

    const exportCollegeDuesToExcel = () => {
        if (!collegeDuesData || collegeDuesData.length === 0) return;

        const dataToExport = collegeDuesData.map((c, idx) => ({
            'S.No': idx + 1,
            'College Name': c.college,
            'Students': c.studentCount || 0,
            'Academic Total': c.academic?.total || 0,
            'Academic Collected': c.academic?.paid || 0,
            'Academic Due': c.academic?.due || 0,
            'Transport Total': c.transport?.total || 0,
            'Transport Collected': c.transport?.paid || 0,
            'Transport Due': c.transport?.due || 0,
            'Hostel Total': c.hostel?.total || 0,
            'Hostel Collected': c.hostel?.paid || 0,
            'Hostel Due': c.hostel?.due || 0,
            'Overall Total': c.overall?.total || 0,
            'Overall Collected': c.overall?.paid || 0,
            'Overall Due': c.overall?.due || 0
        }));

        const totals = collegeDuesData.reduce((acc, c) => ({
            students: acc.students + (Number(c.studentCount) || 0),
            acTotal: acc.acTotal + (Number(c.academic?.total) || 0),
            acPaid: acc.acPaid + (Number(c.academic?.paid) || 0),
            acDue: acc.acDue + (Number(c.academic?.due) || 0),
            trTotal: acc.trTotal + (Number(c.transport?.total) || 0),
            trPaid: acc.trPaid + (Number(c.transport?.paid) || 0),
            trDue: acc.trDue + (Number(c.transport?.due) || 0),
            hoTotal: acc.hoTotal + (Number(c.hostel?.total) || 0),
            hoPaid: acc.hoPaid + (Number(c.hostel?.paid) || 0),
            hoDue: acc.hoDue + (Number(c.hostel?.due) || 0),
            ovTotal: acc.ovTotal + (Number(c.overall?.total) || 0),
            ovPaid: acc.ovPaid + (Number(c.overall?.paid) || 0),
            ovDue: acc.ovDue + (Number(c.overall?.due) || 0)
        }), { students: 0, acTotal: 0, acPaid: 0, acDue: 0, trTotal: 0, trPaid: 0, trDue: 0, hoTotal: 0, hoPaid: 0, hoDue: 0, ovTotal: 0, ovPaid: 0, ovDue: 0 });

        dataToExport.push({
            'S.No': '',
            'College Name': 'Grand Total',
            'Students': totals.students,
            'Academic Total': totals.acTotal,
            'Academic Collected': totals.acPaid,
            'Academic Due': totals.acDue,
            'Transport Total': totals.trTotal,
            'Transport Collected': totals.trPaid,
            'Transport Due': totals.trDue,
            'Hostel Total': totals.hoTotal,
            'Hostel Collected': totals.hoPaid,
            'Hostel Due': totals.hoDue,
            'Overall Total': totals.ovTotal,
            'Overall Collected': totals.ovPaid,
            'Overall Due': totals.ovDue
        });

        const ws = XLSX.utils.json_to_sheet(dataToExport);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'College Dues Summary');
        const academicYearStr = topFilters.batch || 'All';
        XLSX.writeFile(wb, `College_Wise_Dues_${academicYearStr}.xlsx`);
    };

    const handlePrintCollegeDues = () => {
        if (!collegeDuesData || collegeDuesData.length === 0) return;

        const printedOn = new Date().toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            day: '2-digit', month: 'short', year: 'numeric',
            hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true
        });

        const totals = collegeDuesData.reduce((acc, c) => ({
            students: acc.students + (Number(c.studentCount) || 0),
            acTotal: acc.acTotal + (Number(c.academic?.total) || 0),
            acPaid: acc.acPaid + (Number(c.academic?.paid) || 0),
            acDue: acc.acDue + (Number(c.academic?.due) || 0),
            trTotal: acc.trTotal + (Number(c.transport?.total) || 0),
            trPaid: acc.trPaid + (Number(c.transport?.paid) || 0),
            trDue: acc.trDue + (Number(c.transport?.due) || 0),
            hoTotal: acc.hoTotal + (Number(c.hostel?.total) || 0),
            hoPaid: acc.hoPaid + (Number(c.hostel?.paid) || 0),
            hoDue: acc.hoDue + (Number(c.hostel?.due) || 0),
            ovTotal: acc.ovTotal + (Number(c.overall?.total) || 0),
            ovPaid: acc.ovPaid + (Number(c.overall?.paid) || 0),
            ovDue: acc.ovDue + (Number(c.overall?.due) || 0)
        }), { students: 0, acTotal: 0, acPaid: 0, acDue: 0, trTotal: 0, trPaid: 0, trDue: 0, hoTotal: 0, hoPaid: 0, hoDue: 0, ovTotal: 0, ovPaid: 0, ovDue: 0 });

        const htmlContent = `
            <!DOCTYPE html>
            <html>
            <head>
                <title>College-Wise Dues Report - ${topFilters.batch || 'All'}</title>
                <style>
                    @page { size: A4 landscape; margin: 8mm; }
                    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 10px; color: #1e293b; margin: 0; padding: 8px; }
                    .header { text-align: center; margin-bottom: 10px; border-bottom: 2px solid #0f172a; padding-bottom: 6px; }
                    .title { font-size: 16px; font-weight: 700; text-transform: uppercase; margin: 0; color: #0f172a; }
                    .subtitle { font-size: 10.5px; color: #475569; margin-top: 3px; }
                    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
                    th, td { border: 1px solid #cbd5e1; padding: 4px 6px; font-size: 9px; }
                    th { background-color: #f1f5f9; font-weight: 700; text-align: right; }
                    th.center, td.center { text-align: center; }
                    th.left, td.left { text-align: left; }
                    .cat-academic { background-color: #eff6ff; }
                    .cat-transport { background-color: #fffbeb; }
                    .cat-hostel { background-color: #faf5ff; }
                    .cat-overall { background-color: #f8fafc; }
                    .text-red { color: #dc2626; font-weight: 700; }
                    .text-green { color: #16a34a; font-weight: 600; }
                    .grand-total { background-color: #0f172a; color: #ffffff; font-weight: 700; }
                    .grand-total td { border-color: #0f172a; color: #ffffff; }
                    .footer { margin-top: 8px; font-size: 8.5px; color: #64748b; display: flex; justify-content: space-between; }
                </style>
            </head>
            <body>
                <div class="header">
                    <div class="title">College-Wise Dues Summary Report</div>
                    <div class="subtitle">Academic Year: <strong>${topFilters.batch || 'All'}</strong> | Generated On: ${printedOn} IST</div>
                </div>
                <table>
                    <thead>
                        <tr>
                            <th rowspan="2" class="center">#</th>
                            <th rowspan="2" class="left">College Name</th>
                            <th rowspan="2" class="center">Students</th>
                            <th colspan="3" class="center cat-academic">Academic Fees</th>
                            <th colspan="3" class="center cat-transport">Transport Fees</th>
                            <th colspan="3" class="center cat-hostel">Hostel Fees</th>
                            <th colspan="3" class="center cat-overall">Overall Total</th>
                        </tr>
                        <tr>
                            <th class="cat-academic">Total</th>
                            <th class="cat-academic">Collected</th>
                            <th class="cat-academic">Due</th>
                            <th class="cat-transport">Total</th>
                            <th class="cat-transport">Collected</th>
                            <th class="cat-transport">Due</th>
                            <th class="cat-hostel">Total</th>
                            <th class="cat-hostel">Collected</th>
                            <th class="cat-hostel">Due</th>
                            <th class="cat-overall">Total Fee</th>
                            <th class="cat-overall">Collected</th>
                            <th class="cat-overall">Total Due</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${collegeDuesData.map((c, idx) => `
                            <tr>
                                <td class="center">${idx + 1}</td>
                                <td class="left"><strong>${c.college}</strong></td>
                                <td class="center">${c.studentCount}</td>
                                <td>₹${(c.academic?.total || 0).toLocaleString('en-IN')}</td>
                                <td class="text-green">₹${(c.academic?.paid || 0).toLocaleString('en-IN')}</td>
                                <td class="${(c.academic?.due || 0) > 0 ? 'text-red' : ''}">₹${(c.academic?.due || 0).toLocaleString('en-IN')}</td>
                                <td>₹${(c.transport?.total || 0).toLocaleString('en-IN')}</td>
                                <td class="text-green">₹${(c.transport?.paid || 0).toLocaleString('en-IN')}</td>
                                <td class="${(c.transport?.due || 0) > 0 ? 'text-red' : ''}">₹${(c.transport?.due || 0).toLocaleString('en-IN')}</td>
                                <td>₹${(c.hostel?.total || 0).toLocaleString('en-IN')}</td>
                                <td class="text-green">₹${(c.hostel?.paid || 0).toLocaleString('en-IN')}</td>
                                <td class="${(c.hostel?.due || 0) > 0 ? 'text-red' : ''}">₹${(c.hostel?.due || 0).toLocaleString('en-IN')}</td>
                                <td><strong>₹${(c.overall?.total || 0).toLocaleString('en-IN')}</strong></td>
                                <td class="text-green"><strong>₹${(c.overall?.paid || 0).toLocaleString('en-IN')}</strong></td>
                                <td class="${(c.overall?.due || 0) > 0 ? 'text-red' : ''}"><strong>₹${(c.overall?.due || 0).toLocaleString('en-IN')}</strong></td>
                            </tr>
                        `).join('')}
                    </tbody>
                    <tfoot>
                        <tr class="grand-total">
                            <td colspan="2" class="left"><strong>GRAND TOTAL (${collegeDuesData.length} COLLEGES)</strong></td>
                            <td class="center">${totals.students}</td>
                            <td>₹${totals.acTotal.toLocaleString('en-IN')}</td>
                            <td>₹${totals.acPaid.toLocaleString('en-IN')}</td>
                            <td>₹${totals.acDue.toLocaleString('en-IN')}</td>
                            <td>₹${totals.trTotal.toLocaleString('en-IN')}</td>
                            <td>₹${totals.trPaid.toLocaleString('en-IN')}</td>
                            <td>₹${totals.trDue.toLocaleString('en-IN')}</td>
                            <td>₹${totals.hoTotal.toLocaleString('en-IN')}</td>
                            <td>₹${totals.hoPaid.toLocaleString('en-IN')}</td>
                            <td>₹${totals.hoDue.toLocaleString('en-IN')}</td>
                            <td>₹${totals.ovTotal.toLocaleString('en-IN')}</td>
                            <td>₹${totals.ovPaid.toLocaleString('en-IN')}</td>
                            <td>₹${totals.ovDue.toLocaleString('en-IN')}</td>
                        </tr>
                    </tfoot>
                </table>
                <div class="footer">
                    <span>PYDAH Educational Academy - Fee Management System</span>
                    <span>Printed automatically</span>
                </div>
            </body>
            </html>
        `;
        printHtmlDocument(htmlContent);
    };

    const handleOverallPrint = async (includeDetails = false) => {
        if (!filteredData || filteredData.length === 0) return;
        setPrintGenerating(true);
        try {
            const feeHeadLabels = selectedFeeHeadIds.length > 0
                ? feeHeadFilterOptions
                    .filter((fh) => selectedFeeHeadIds.includes(fh.value))
                    .map((fh) => fh.label)
                    .join(', ')
                : 'All Fee Heads';

            // Lean rows with already-filtered amounts (fee-head / scholarship) so print matches the grid
            const printReportData = filteredData.map((s) => ({
                pin_no: s.pin_no,
                admission_number: s.admission_number,
                student_name: s.student_name,
                current_year: s.current_year,
                year: s.year,
                studentYear: s.studentYear,
                college: s.college,
                course: s.course,
                branch: s.branch,
                batch: s.batch || filters.batch,
                totalFee: Number(s.totalFee || 0),
                paidAmount: Number(s.paidAmount || 0),
                dueAmount: Number(s.dueAmount || 0),
                activeDue: Number(s.activeDue || 0),
                concessionAmount: Number(s.concessionAmount || 0),
                previousDue: Number(s.previousDue || 0),
                termDues: Array.isArray(s.termDues) ? s.termDues.map((v) => Number(v || 0)) : [],
                termDueDates: Array.isArray(s.termDueDates) ? s.termDueDates : [],
                yearDues: s.yearDues || {},
                feeHeadYearBreakdown: s.feeHeadYearBreakdown || [],
                scholarshipStatus: s.scholarshipStatus,
                ...(includeDetails ? { 
                    groupedFeeDetails: s.groupedFeeDetails || null,
                    feeHeadYearBreakdown: s.feeHeadYearBreakdown || []
                } : {})
            }));

            const printedOn = `${new Date().toLocaleString('en-IN', {
                timeZone: 'Asia/Kolkata',
                day: '2-digit',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: true
            })} IST`;

            const response = await api.post('/print', {
                template: 'due-report',
                data: {
                    type: 'overall',
                    reportMode,
                    batchYearsList,
                    reportData: printReportData,
                    includeDetails,
                    printedOn,
                    filters: {
                        college: filters.college,
                        course: filters.course,
                        branch: filters.branch.join(','),
                        year: reportMode === 'batch' ? '' : (Array.isArray(filters.year) ? filters.year.join(',') : (filters.year || '')),
                        quota: filters.quota.join(','),
                        batch: filters.batch || topFilters.batch,
                        campusId: filters.campusId !== 'all' ? filters.campusId : topFilters.campusId,
                        studentStatus: Array.isArray(filters.studentStatus) ? filters.studentStatus.join(', ') : filters.studentStatus,
                        feeHeads: feeHeadLabels,
                        scholarshipMode: excludeScholarship ? 'Without Sch' : 'With Sch',
                        search: searchTerm.trim() || '',
                        reportMode
                    },
                    summary: {
                        totalStudents: printReportData.length,
                        totalFee: printReportData.reduce((sum, s) => sum + Number(s.totalFee || 0), 0),
                        totalConcession: printReportData.reduce((sum, s) => sum + Number(s.concessionAmount || 0), 0),
                        totalCollected: printReportData.reduce((sum, s) => sum + Number(s.paidAmount || 0), 0),
                        totalPreviousDue: printReportData.reduce((sum, s) => sum + Number(s.previousDue || 0), 0),
                        totalActiveDue: printReportData.reduce((sum, s) => sum + Number(s.activeDue || 0), 0),
                        totalDue: printReportData.reduce((sum, s) => sum + Number(s.dueAmount || 0), 0),
                    }
                }
            });
            printHtmlDocument(response.data);
            setShowPrintModal(false);
        } catch (err) {
            console.error('Failed to print overall due report:', err);
            alert('Failed to print report.');
        } finally {
            setPrintGenerating(false);
        }
    };

    const handlePrintIndividual = async (student) => {
        try {
            const response = await api.post('/print', {
                template: 'due-report',
                data: {
                    type: 'individual',
                    reportMode,
                    batchYearsList,
                    maxTerms,
                    termHeaderDates,
                    filters: {
                        college: student.college || filters.college || '',
                        course: student.course || filters.course || '',
                        branch: student.branch || filters.branch || '',
                        year: student.current_year || student.year || filters.year || '',
                        batch: student.batch || filters.batch || '',
                        studentStatus: student.student_status || student.studentStatus || '',
                        quota: student.stud_type || student.quota || ''
                    },
                    student: {
                        ...student,
                        college: student.college || filters.college || '',
                        course: student.course || filters.course || '',
                        branch: student.branch || filters.branch || '',
                        year: student.current_year || student.year || filters.year || '',
                        batch: student.batch || filters.batch || '',
                        yearDues: student.yearDues || {},
                        feeHeadYearBreakdown: student.feeHeadYearBreakdown || []
                    }
                }
            });
            printHtmlDocument(response.data);
        } catch (err) {
            console.error('Failed to print individual due report:', err);
            alert('Failed to print statement.');
        }
    };

    const exportToExcel = () => {
        if (!filteredData || filteredData.length === 0) {
            alert('No data to export.');
            return;
        }

        const isBatch = reportMode === 'batch';
        const collegeName = (filters.college || 'PYDAH EDUCATIONAL INSTITUTIONS').toUpperCase();
        const reportTitle = isBatch
            ? `BATCH-WISE DUE REPORT (${filters.batch ? `BATCH: ${filters.batch}` : 'ALL BATCHES'})`
            : `STUDENT FEE DUE REPORT (${filters.batch || currentAcademicYear ? `ACADEMIC YEAR: ${filters.batch || currentAcademicYear}` : 'ALL ACADEMIC YEARS'})`;

        const filterSummaryParts = [
            filters.course ? `Course: ${filters.course}` : 'Course: All',
            filters.branch?.length ? `Branch: ${Array.isArray(filters.branch) ? filters.branch.join(', ') : filters.branch}` : 'Branch: All',
            filters.year ? `Year: ${filters.year}` : (!isBatch ? 'Year: All' : null),
            filters.quota?.length ? `Quota: ${Array.isArray(filters.quota) ? filters.quota.join(', ') : filters.quota}` : null,
            selectedFeeHeadIds.length > 0 ? `Fee Head: Filtered (${selectedFeeHeadIds.length})` : null,
            excludeScholarship ? 'Mode: Without Sch' : 'Mode: With Sch',
            `Students: ${filteredData.length}`
        ].filter(Boolean);
        const filterSubtitle = filterSummaryParts.join('  |  ');

        const timestampStr = `Generated on: ${new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })}${searchTerm ? `  |  Search: "${searchTerm}"` : ''}`;

        // Table Headers replicating main table
        let tableHeaders = [];
        if (isBatch) {
            tableHeaders = [
                "#",
                "Pin No",
                "Adm No",
                "Student Name",
                "Quota",
                "Student Status",
                "Course / Branch",
                ...batchYearsList.map(y => `Year ${y} Due`),
                "Overall Due"
            ];
        } else {
            tableHeaders = [
                "#",
                "Pin No",
                "Adm No",
                "Student Name",
                "Quota",
                "Student Status",
                "Course / Branch",
                "Total Fee",
                "Concession",
                "Paid",
                ...Array.from({ length: maxTerms }).map((_, i) => (
                    termHeaderDates[i] ? `T${i + 1} Due (${termHeaderDates[i]})` : `T${i + 1} Due`
                )),
                "Previous Due",
                "Active Due",
                "Due"
            ];
        }

        const totalCols = tableHeaders.length;

        // Data Rows
        const dataRows = [];
        const restrictToCurrentYear = receiptSettings?.showCardsUpToCurrentYear !== false;
        if (isBatch) {
            filteredData.forEach((st, idx) => {
                const nameWithSch = st.student_name + (String(st.scholarshipStatus).toLowerCase() === 'eligible' ? ' (Sch)' : '');
                const courseBranch = [st.course, st.branch].filter(Boolean).join(' - ') || '—';
                const studType = st.stud_type || st.student_type || st.quota || '—';
                const studentStatus = st.student_status || st.studentStatus || '—';
                const studentCurrentYear = Number(st.current_year || 1);
                const yearVals = batchYearsList.map(y => {
                    if (restrictToCurrentYear && Number(y) > studentCurrentYear) return '-';
                    return Number(st.yearDues?.[y] || 0);
                });
                const batchOverallDue = batchYearsList.reduce((sum, y) => {
                    if (restrictToCurrentYear && Number(y) > studentCurrentYear) return sum;
                    return sum + Number(st.yearDues?.[y] || 0);
                }, 0);
                const row = [
                    idx + 1,
                    st.pin_no || '—',
                    st.admission_number || '—',
                    nameWithSch,
                    studType,
                    studentStatus,
                    courseBranch,
                    ...yearVals,
                    batchOverallDue
                ];
                dataRows.push(row);
            });
        } else {
            filteredData.forEach((st, idx) => {
                const nameWithSch = st.student_name + (String(st.scholarshipStatus).toLowerCase() === 'eligible' ? ' (Sch)' : '');
                const courseBranch = [st.course, st.branch].filter(Boolean).join(' - ') || '—';
                const studType = st.stud_type || st.student_type || st.quota || '—';
                const studentStatus = st.student_status || st.studentStatus || '—';
                const termVals = [];
                for (let i = 0; i < maxTerms; i++) {
                    termVals.push(Number(st.termDues?.[i] || 0));
                }
                const row = [
                    idx + 1,
                    st.pin_no || '—',
                    st.admission_number || '—',
                    nameWithSch,
                    studType,
                    studentStatus,
                    courseBranch,
                    Number(st.totalFee || 0),
                    Number(st.concessionAmount || 0),
                    Number(st.paidAmount || 0),
                    ...termVals,
                    Number(st.previousDue || 0),
                    Number(st.activeDue || 0),
                    Number(st.dueAmount || 0)
                ];
                dataRows.push(row);
            });
        }

        // Summary / Total Row
        let totalRow = [];
        if (isBatch) {
            const sumBatchYears = {};
            batchYearsList.forEach(y => { sumBatchYears[y] = 0; });
            let sumOverallDue = 0;
            filteredData.forEach(st => {
                const studentCurrentYear = Number(st.current_year || 1);
                let stDue = 0;
                batchYearsList.forEach(y => {
                    if (restrictToCurrentYear && Number(y) > studentCurrentYear) return;
                    const val = Number(st.yearDues?.[y] || 0);
                    sumBatchYears[y] += val;
                    stDue += val;
                });
                sumOverallDue += stDue;
            });
            totalRow = [
                "TOTAL", "", "", "", "", "", "",
                ...batchYearsList.map(y => sumBatchYears[y]),
                sumOverallDue
            ];
        } else {
            let sumTotalFee = 0;
            let sumConcession = 0;
            let sumPaid = 0;
            const sumTerms = Array(maxTerms).fill(0);
            let sumPreviousDue = 0;
            let sumActiveDue = 0;
            let sumDue = 0;

            filteredData.forEach(st => {
                sumTotalFee += Number(st.totalFee || 0);
                sumConcession += Number(st.concessionAmount || 0);
                sumPaid += Number(st.paidAmount || 0);
                for (let i = 0; i < maxTerms; i++) {
                    sumTerms[i] += Number(st.termDues?.[i] || 0);
                }
                sumPreviousDue += Number(st.previousDue || 0);
                sumActiveDue += Number(st.activeDue || 0);
                sumDue += Number(st.dueAmount || 0);
            });

            totalRow = [
                "TOTAL", "", "", "", "", "", "",
                sumTotalFee,
                sumConcession,
                sumPaid,
                ...sumTerms,
                sumPreviousDue,
                sumActiveDue,
                sumDue
            ];
        }

        // Construct Worksheet Data
        const aoa = [
            [collegeName],
            [reportTitle],
            [filterSubtitle],
            [timestampStr],
            tableHeaders,
            ...dataRows,
            totalRow,
            [],
            ["* This is a system-generated student fee due report for internal records only."]
        ];

        const totalRowIdx = 5 + dataRows.length;
        const footerRowIdx = aoa.length - 1;

        // Merges for header titles, total row, and footer
        const merges = [
            { s: { r: 0, c: 0 }, e: { r: 0, c: totalCols - 1 } },
            { s: { r: 1, c: 0 }, e: { r: 1, c: totalCols - 1 } },
            { s: { r: 2, c: 0 }, e: { r: 2, c: totalCols - 1 } },
            { s: { r: 3, c: 0 }, e: { r: 3, c: totalCols - 1 } },
            { s: { r: totalRowIdx, c: 0 }, e: { r: totalRowIdx, c: 6 } },
            { s: { r: footerRowIdx, c: 0 }, e: { r: footerRowIdx, c: totalCols - 1 } }
        ];

        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!merges'] = merges;

        // Column widths
        if (isBatch) {
            ws['!cols'] = [
                { wch: 6 },  // #
                { wch: 15 }, // Pin No
                { wch: 15 }, // Adm No
                { wch: 28 }, // Student Name
                { wch: 14 }, // Quota
                { wch: 15 }, // Student Status
                { wch: 22 }, // Course / Branch
                ...batchYearsList.map(() => ({ wch: 16 })), // Year X Due
                { wch: 16 }  // Overall Due
            ];
        } else {
            ws['!cols'] = [
                { wch: 6 },  // #
                { wch: 15 }, // Pin No
                { wch: 15 }, // Adm No
                { wch: 28 }, // Student Name
                { wch: 14 }, // Quota
                { wch: 15 }, // Student Status
                { wch: 22 }, // Course / Branch
                { wch: 14 }, // Total Fee
                { wch: 13 }, // Concession
                { wch: 13 }, // Paid
                ...Array.from({ length: maxTerms }).map(() => ({ wch: 16 })), // Dynamic Terms
                { wch: 14 }, // Previous Due
                { wch: 14 }, // Active Due
                { wch: 14 }  // Due
            ];
        }

        // Row heights
        ws['!rows'] = [
            { hpt: 30 }, // Row 0
            { hpt: 24 }, // Row 1
            { hpt: 20 }, // Row 2
            { hpt: 18 }, // Row 3
            { hpt: 26 }, // Row 4 (Table Header)
            ...dataRows.map(() => ({ hpt: 20 })),
            { hpt: 24 }, // Total Row
            { hpt: 12 }, // Spacing
            { hpt: 18 }  // Footer Note
        ];

        const borderThin = {
            top: { style: 'thin', color: { rgb: 'CBD5E1' } },
            bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
            left: { style: 'thin', color: { rgb: 'CBD5E1' } },
            right: { style: 'thin', color: { rgb: 'CBD5E1' } }
        };

        const borderTotal = {
            top: { style: 'medium', color: { rgb: '0F172A' } },
            bottom: { style: 'double', color: { rgb: '0F172A' } },
            left: { style: 'thin', color: { rgb: 'CBD5E1' } },
            right: { style: 'thin', color: { rgb: 'CBD5E1' } }
        };

        // Style Row 0: College Name (Navy Blue, White bold text)
        for (let c = 0; c < totalCols; c++) {
            const ref = XLSX.utils.encode_cell({ r: 0, c });
            if (!ws[ref]) ws[ref] = { t: 's', v: '' };
            ws[ref].s = {
                fill: { fgColor: { rgb: '1E3A8A' } },
                font: { name: 'Arial', sz: 14, bold: true, color: { rgb: 'FFFFFF' } },
                alignment: { horizontal: 'center', vertical: 'center' }
            };
        }

        // Style Row 1: Subtitle Report Title (Royal Blue, White bold text)
        for (let c = 0; c < totalCols; c++) {
            const ref = XLSX.utils.encode_cell({ r: 1, c });
            if (!ws[ref]) ws[ref] = { t: 's', v: '' };
            ws[ref].s = {
                fill: { fgColor: { rgb: '2563EB' } },
                font: { name: 'Arial', sz: 11, bold: true, color: { rgb: 'FFFFFF' } },
                alignment: { horizontal: 'center', vertical: 'center' }
            };
        }

        // Style Row 2: Filter Summary (Ice Blue, Slate text)
        for (let c = 0; c < totalCols; c++) {
            const ref = XLSX.utils.encode_cell({ r: 2, c });
            if (!ws[ref]) ws[ref] = { t: 's', v: '' };
            ws[ref].s = {
                fill: { fgColor: { rgb: 'EFF6FF' } },
                font: { name: 'Arial', sz: 9, bold: true, color: { rgb: '1E293B' } },
                alignment: { horizontal: 'center', vertical: 'center' }
            };
        }

        // Style Row 3: Timestamp & Search
        for (let c = 0; c < totalCols; c++) {
            const ref = XLSX.utils.encode_cell({ r: 3, c });
            if (!ws[ref]) ws[ref] = { t: 's', v: '' };
            ws[ref].s = {
                fill: { fgColor: { rgb: 'F8FAFC' } },
                font: { name: 'Arial', sz: 8.5, italic: true, color: { rgb: '64748B' } },
                alignment: { horizontal: 'center', vertical: 'center' }
            };
        }

        // Style Row 4: Table Headers (Dark Slate, White text)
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
        dataRows.forEach((row, sIdx) => {
            const rIdx = 5 + sIdx;
            const bgRgb = sIdx % 2 === 0 ? 'FFFFFF' : 'F8FAFC';

            for (let c = 0; c < totalCols; c++) {
                const ref = XLSX.utils.encode_cell({ r: rIdx, c });
                if (!ws[ref]) ws[ref] = { t: 's', v: '' };

                const rawVal = row[c];
                const isNum = typeof rawVal === 'number';

                let alignH = 'center';
                let isBold = false;
                let fontColor = '334155';
                let cellBg = bgRgb;

                if (c === 0) {
                    alignH = 'center';
                    isBold = true;
                    fontColor = '64748B';
                } else if (c === 1 || c === 2) {
                    alignH = 'center';
                    fontColor = '475569';
                } else if (c === 3) {
                    alignH = 'left';
                    isBold = true;
                    fontColor = '0F172A';
                } else if (c === 4) {
                    alignH = 'center';
                    fontColor = '475569';
                } else if (c === 5) {
                    alignH = 'center';
                    fontColor = String(rawVal).toLowerCase().includes('regular') ? '475569' : 'D97706';
                    isBold = !String(rawVal).toLowerCase().includes('regular') && rawVal !== '—';
                } else if (c === 6) {
                    alignH = 'left';
                    fontColor = '475569';
                } else if (!isBatch) {
                    alignH = 'right';
                    if (c === 7) {
                        fontColor = '334155';
                    } else if (c === 8) {
                        fontColor = Number(rawVal) > 0 ? '7E22CE' : '94A3B8';
                        isBold = Number(rawVal) > 0;
                    } else if (c === 9) {
                        fontColor = Number(rawVal) > 0 ? '16A34A' : '94A3B8';
                        isBold = Number(rawVal) > 0;
                    } else if (c >= 10 && c < 10 + maxTerms) {
                        cellBg = sIdx % 2 === 0 ? 'F8FAFC' : 'F1F5F9';
                        fontColor = Number(rawVal) > 0 ? 'DC2626' : '94A3B8';
                        isBold = Number(rawVal) > 0;
                    } else if (c === 10 + maxTerms) {
                        fontColor = Number(rawVal) > 0 ? 'DC2626' : '94A3B8';
                        isBold = Number(rawVal) > 0;
                    } else if (c === 11 + maxTerms) {
                        fontColor = Number(rawVal) > 0 ? 'D97706' : '94A3B8';
                        isBold = true;
                    } else if (c === 12 + maxTerms) {
                        fontColor = Number(rawVal) > 0 ? 'DC2626' : '16A34A';
                        isBold = true;
                    }
                } else {
                    alignH = 'right';
                    if (c >= 7 && c < 7 + batchYearsList.length) {
                        cellBg = sIdx % 2 === 0 ? 'F8FAFC' : 'F1F5F9';
                        if (rawVal === '-' || rawVal === '—') {
                            alignH = 'center';
                            fontColor = '94A3B8';
                            isBold = false;
                        } else {
                            fontColor = Number(rawVal) > 0 ? 'DC2626' : '94A3B8';
                            isBold = Number(rawVal) > 0;
                        }
                    } else {
                        fontColor = Number(rawVal) > 0 ? 'DC2626' : '16A34A';
                        isBold = true;
                    }
                }

                ws[ref].s = {
                    fill: { fgColor: { rgb: cellBg } },
                    font: { name: 'Arial', sz: 9.5, bold: isBold, color: { rgb: fontColor } },
                    alignment: { horizontal: alignH, vertical: 'center' },
                    border: borderThin,
                    ...(isNum ? { numFmt: '#,##0' } : {})
                };
                if (isNum) {
                    ws[ref].z = '#,##0';
                }
            }
        });

        // Style Total Row
        for (let c = 0; c < totalCols; c++) {
            const ref = XLSX.utils.encode_cell({ r: totalRowIdx, c });
            if (!ws[ref]) ws[ref] = { t: 's', v: '' };

            const isNum = typeof totalRow[c] === 'number';
            const alignH = c === 0 ? 'center' : (isNum ? 'right' : 'center');

            ws[ref].s = {
                fill: { fgColor: { rgb: 'F1F5F9' } },
                font: { name: 'Arial', sz: 10, bold: true, color: { rgb: '0F172A' } },
                alignment: { horizontal: alignH, vertical: 'center' },
                border: borderTotal,
                ...(isNum ? { numFmt: '#,##0' } : {})
            };
            if (isNum) {
                ws[ref].z = '#,##0';
            }
        }

        // Style Footer Note
        for (let c = 0; c < totalCols; c++) {
            const ref = XLSX.utils.encode_cell({ r: footerRowIdx, c });
            if (!ws[ref]) ws[ref] = { t: 's', v: '' };
            ws[ref].s = {
                font: { name: 'Arial', sz: 8.5, italic: true, color: { rgb: '94A3B8' } },
                alignment: { horizontal: 'center', vertical: 'center' }
            };
        }

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "DueReport");

        const fileCollege = (filters.college || 'College').replace(/[^a-zA-Z0-9_-]/g, '_');
        const fileBatch = (filters.batch || currentAcademicYear || 'All').replace(/[^a-zA-Z0-9_-]/g, '_');
        const fileMode = isBatch ? 'Batch' : 'AcademicYear';
        const fileName = `Due_Report_${fileCollege}_${fileMode}_${fileBatch}.xlsx`;

        XLSX.writeFile(wb, fileName);
    };

    // Sorting logic
    const sortedData = React.useMemo(() => {
        const activeSortField = sortField || 'pin_no';
        const activeSortDir = sortDir || 'asc';

        return [...reportData].sort((a, b) => {
            if (activeSortField === 'pin_no') {
                const pinA = String(a.pin_no || '').trim();
                const pinB = String(b.pin_no || '').trim();
                if (!pinA && pinB) return 1;
                if (pinA && !pinB) return -1;
                if (!pinA && !pinB) {
                    return String(a.admission_number || '').localeCompare(String(b.admission_number || ''), undefined, { numeric: true, sensitivity: 'base' });
                }
                const cmp = pinA.localeCompare(pinB, undefined, { numeric: true, sensitivity: 'base' });
                return activeSortDir === 'asc' ? cmp : -cmp;
            }

            let valA = (activeSortField === 'dueAmount' || activeSortField === 'activeDue' || activeSortField === 'totalFee' || activeSortField === 'paidAmount' || activeSortField === 'concessionAmount' || activeSortField === 'previousDue') ? (a[activeSortField] || 0) : (a[activeSortField] || '');
            let valB = (activeSortField === 'dueAmount' || activeSortField === 'activeDue' || activeSortField === 'totalFee' || activeSortField === 'paidAmount' || activeSortField === 'concessionAmount' || activeSortField === 'previousDue') ? (b[activeSortField] || 0) : (b[activeSortField] || '');

            if (activeSortField?.startsWith('year_')) {
                const yr = Number(activeSortField.replace('year_', ''));
                valA = a.yearDues?.[yr] || 0;
                valB = b.yearDues?.[yr] || 0;
            }

            if (typeof valA === 'string' && activeSortField !== 'totalFee' && activeSortField !== 'paidAmount' && activeSortField !== 'dueAmount' && activeSortField !== 'activeDue' && activeSortField !== 'concessionAmount' && activeSortField !== 'previousDue' && !activeSortField?.startsWith('year_')) {
                return activeSortDir === 'asc'
                    ? String(valA).localeCompare(String(valB), undefined, { numeric: true, sensitivity: 'base' })
                    : String(valB).localeCompare(String(valA), undefined, { numeric: true, sensitivity: 'base' });
            }
            return activeSortDir === 'asc'
                ? (Number(valA) > Number(valB) ? 1 : -1)
                : (Number(valB) > Number(valA) ? 1 : -1);
        });
    }, [reportData, sortField, sortDir]);

    // Recalculate student amounts based on scholarship toggle, fee-head filter, and showCardsUpToCurrentYear setting
    const processedData = React.useMemo(() => {
        const hasFeeHeadFilter = selectedFeeHeadIds.length > 0;
        const restrictToCurrentYear = receiptSettings?.showCardsUpToCurrentYear !== false;

        const selectedIdSet = new Set(selectedFeeHeadIds.map((id) => String(id)));
        const selectedCodeSet = new Set(
            feeHeads
                .filter((fh) => selectedIdSet.has(String(fh._id)))
                .map((fh) => String(fh.code || '').toUpperCase())
                .filter(Boolean)
        );

        const normalizeFeeHeadId = (id) => {
            if (id == null) return '';
            if (typeof id === 'object') return String(id._id || id.id || '');
            return String(id);
        };

        const itemMatchesFeeHeadFilter = (item) => {
            if (!hasFeeHeadFilter) return true;
            const itemId = normalizeFeeHeadId(item.feeHeadId);
            if (itemId && selectedIdSet.has(itemId)) return true;
            const code = String(item.feeHeadCode || '').toUpperCase();
            if (code && selectedCodeSet.has(code)) return true;
            return false;
        };

        const buildYearAndHeadBreakdown = (student, isStudentScholarEligible) => {
            const yearDues = {};
            const headMap = {};
            const studentCurrentYear = Number(student.current_year || 1);

            (student.rawGroupedData || []).forEach(item => {
                if (!itemMatchesFeeHeadFilter(item)) return;

                const yr = Number(item.studentYear || 1);
                if (restrictToCurrentYear && yr > studentCurrentYear) return;

                const feeCode = String(item.feeHeadCode || '').toUpperCase();
                const isServiceFee = feeCode === 'HST01' || feeCode === 'TRN' || feeCode === 'TRN01';
                const shouldExclude = excludeScholarship && isStudentScholarEligible && item.isScholarshipApplicable && !isServiceFee;
                if (shouldExclude) return;

                const itemDue = Math.max(0, (item.totalAmount || 0) - (item.paidAmount || 0) - (item.concessionAmount || 0));

                yearDues[yr] = (yearDues[yr] || 0) + itemDue;

                const headKey = item.feeHeadId ? String(item.feeHeadId) : (item.feeHeadName || 'unknown');
                if (!headMap[headKey]) {
                    headMap[headKey] = {
                        headId: headKey,
                        headName: item.feeHeadName || 'Unknown',
                        headCode: item.feeHeadCode || '',
                        yearDues: {},
                        totalDue: 0
                    };
                }
                headMap[headKey].yearDues[yr] = (headMap[headKey].yearDues[yr] || 0) + itemDue;
                headMap[headKey].totalDue += itemDue;
            });

            return {
                yearDues,
                feeHeadYearBreakdown: Object.values(headMap)
            };
        };

        if (!excludeScholarship && !hasFeeHeadFilter) {
            return sortedData.map(student => {
                const breakdown = buildYearAndHeadBreakdown(student, false);
                const currentSelectedYr = parseInt(filters.year, 10) || Number(student.current_year || 1);
                const studentCurrentYear = Number(student.current_year || 1);
                let prevDueCalc = student.previousDue != null ? Number(student.previousDue) : 0;
                const rawSourceYearDues = student.yearDues || breakdown.yearDues || {};
                const sourceYearDues = {};
                Object.entries(rawSourceYearDues).forEach(([yrStr, val]) => {
                    if (restrictToCurrentYear && Number(yrStr) > studentCurrentYear) return;
                    sourceYearDues[yrStr] = val;
                });

                if (student.previousDue == null && sourceYearDues) {
                    Object.entries(sourceYearDues).forEach(([yrStr, yrDue]) => {
                        const yrNum = Number(yrStr);
                        if (yrNum < currentSelectedYr) {
                            prevDueCalc += (Number(yrDue) || 0);
                        }
                    });
                }
                const previousDue = Math.max(0, prevDueCalc);
                const activeDue = student.previousDue != null
                    ? (student.activeDue || 0)
                    : Math.max(0, (student.activeDue || 0) + previousDue);

                const batchTotalDue = Object.values(sourceYearDues).reduce((sum, d) => sum + Number(d || 0), 0);
                const dueAmount = reportMode === 'batch' ? batchTotalDue : (student.dueAmount || 0);

                return {
                    ...student,
                    yearDues: sourceYearDues,
                    feeHeadYearBreakdown: breakdown.feeHeadYearBreakdown,
                    dueAmount,
                    previousDue,
                    activeDue
                };
            });
        }

        const runClientTermAllocation = (
            totalAmount,
            paidAmount,
            concessionAmount,
            terms,
            declarationConcessionAmount = null,
            applicationConcessionAmount = null
        ) => {
            const list = Array.isArray(terms) && terms.length > 0
                ? terms
                : [{ termNumber: 1, percentage: 100, amount: totalAmount }];

            let allocated = 0;
            const targets = list.map((t, idx) => {
                const isLast = idx === list.length - 1;
                let target;
                if (isLast) {
                    target = Math.max(0, Math.round(totalAmount) - allocated);
                } else if (t.amount != null && Number(t.amount) > 0) {
                    target = Math.round(Number(t.amount));
                } else if (t.percentage != null && Number(t.percentage) > 0) {
                    target = Math.round((totalAmount * Number(t.percentage)) / 100);
                } else {
                    target = Math.round(totalAmount / list.length);
                }
                allocated += target;

                let isTermActive = false;
                if (t.dueDate) {
                    const d = new Date(t.dueDate);
                    if (!isNaN(d.getTime())) {
                        const today = new Date();
                        today.setHours(0, 0, 0, 0);
                        d.setHours(0, 0, 0, 0);
                        isTermActive = today >= d;
                    } else {
                        isTermActive = t.isActiveTerm !== undefined ? !!t.isActiveTerm : false;
                    }
                } else if (t.isActiveTerm !== undefined) {
                    isTermActive = !!t.isActiveTerm;
                } else {
                    isTermActive = false;
                }

                return {
                    termNumber: Number(t.termNumber) || idx + 1,
                    target,
                    dueDate: t.dueDate || null,
                    isActiveTerm: isTermActive
                };
            });

            const hasSplitConcession = declarationConcessionAmount != null || applicationConcessionAmount != null;
            const declConc = hasSplitConcession
                ? Math.max(0, Math.round(Number(declarationConcessionAmount) || 0))
                : 0;
            let remainingApp = hasSplitConcession
                ? Math.max(0, Math.round(Number(applicationConcessionAmount) || 0))
                : Math.max(0, Math.round(Number(concessionAmount) || 0));

            const count = Math.max(1, targets.length);
            const baseDecl = Math.floor(declConc / count);
            const declShares = Array.from({ length: count }, () => baseDecl);
            declShares[count - 1] += declConc - baseDecl * count;

            const rows = targets.map((t, idx) => {
                const declTake = Math.min(declShares[idx], t.target);
                return {
                    ...t,
                    balance: Math.max(0, t.target - declTake)
                };
            });

            let remainingPaid = Math.max(0, Math.round(Number(paidAmount) || 0));
            for (const row of rows) {
                const paidTake = Math.min(remainingPaid, row.balance);
                row.balance -= paidTake;
                remainingPaid -= paidTake;
            }

            for (const row of rows) {
                if (remainingApp <= 0) break;
                if (row.balance <= 0) continue;
                const appTake = Math.min(remainingApp, row.balance);
                row.balance -= appTake;
                remainingApp -= appTake;
            }

            return rows.map(row => ({
                termNumber: row.termNumber,
                balance: Math.max(0, row.balance),
                dueDate: row.dueDate,
                isActiveTerm: row.isActiveTerm
            }));
        };

        return sortedData.map(student => {
            const isStudentScholarEligible = String(student.scholarshipStatus || '').toLowerCase() === 'eligible';
            const breakdown = buildYearAndHeadBreakdown(student, isStudentScholarEligible);

            // Without Sch does not change non-eligible students — keep backend term columns (T1/T3 etc.)
            if (excludeScholarship && !hasFeeHeadFilter && !isStudentScholarEligible) {
                const batchTotalDue = Object.values(breakdown.yearDues || {}).reduce((sum, d) => sum + Number(d || 0), 0);
                return {
                    ...student,
                    yearDues: breakdown.yearDues,
                    feeHeadYearBreakdown: breakdown.feeHeadYearBreakdown,
                    dueAmount: reportMode === 'batch' ? batchTotalDue : student.dueAmount
                };
            }

            let totalFee = 0;
            let paidAmount = 0;
            let concessionAmount = 0;
            const studentTermDues = {};
            const feeDetailsMap = {};
            const catSums = {
                academic: { total: 0, paid: 0, concession: 0, due: 0, termsMap: {} },
                hostel: { total: 0, paid: 0, concession: 0, due: 0, termsMap: {} },
                transport: { total: 0, paid: 0, concession: 0, due: 0, termsMap: {} }
            };

            const getCategoryKey = (item) => {
                const code = String(item.feeHeadCode || '').toUpperCase();
                if (code === 'HST01') return 'hostel';
                if (code === 'TRN' || code === 'TRN01') return 'transport';
                return 'academic';
            };

            (student.rawGroupedData || []).forEach(item => {
                if (!itemMatchesFeeHeadFilter(item)) {
                    return;
                }

                const yr = Number(item.studentYear || 1);
                const studentCurrentYear = Number(student.current_year || 1);
                if (restrictToCurrentYear && yr > studentCurrentYear) {
                    return;
                }

                const feeCode = String(item.feeHeadCode || '').toUpperCase();
                const isServiceFee = feeCode === 'HST01' || feeCode === 'TRN' || feeCode === 'TRN01';
                const shouldExclude = excludeScholarship && isStudentScholarEligible && item.isScholarshipApplicable && !isServiceFee;

                if (!shouldExclude) {
                    totalFee += (item.totalAmount || 0);
                    paidAmount += (item.paidAmount || 0);
                    concessionAmount += (item.concessionAmount || 0);

                    const itemBalance = Math.max(0, (item.totalAmount || 0) - (item.paidAmount || 0) - (item.concessionAmount || 0));

                    const termAllocations = runClientTermAllocation(
                        item.totalAmount || 0,
                        item.paidAmount || 0,
                        item.concessionAmount || 0,
                        item.terms,
                        item.declarationConcessionAmount,
                        item.applicationConcessionAmount
                    );

                    termAllocations.forEach(tAlloc => {
                        const termNum = tAlloc.termNumber;
                        if (!studentTermDues[termNum]) studentTermDues[termNum] = 0;
                        studentTermDues[termNum] += tAlloc.balance;

                        const catKey = getCategoryKey(item);
                        const catSum = catSums[catKey];

                        if (!catSum.termsMap[termNum]) {
                            catSum.termsMap[termNum] = {
                                termNumber: termNum,
                                termTarget: 0,
                                balance: 0,
                                dueDate: null,
                                isActiveTerm: false
                            };
                        }

                        catSum.termsMap[termNum].balance += tAlloc.balance;
                        if (tAlloc.dueDate) {
                            catSum.termsMap[termNum].dueDate = tAlloc.dueDate;
                        }
                        if (tAlloc.isActiveTerm) {
                            catSum.termsMap[termNum].isActiveTerm = true;
                        }
                    });

                    const headIdStr = normalizeFeeHeadId(item.feeHeadId) || 'unknown';
                    if (!feeDetailsMap[headIdStr]) {
                        feeDetailsMap[headIdStr] = { total: 0, paid: 0, due: 0, headName: item.feeHeadName || 'Unknown', headCode: item.feeHeadCode || '' };
                    }
                    feeDetailsMap[headIdStr].total += (item.totalAmount || 0);
                    feeDetailsMap[headIdStr].paid += (item.paidAmount || 0);
                    feeDetailsMap[headIdStr].due += itemBalance;

                    const catKey = getCategoryKey(item);
                    const catSum = catSums[catKey];

                    catSum.total += (item.totalAmount || 0);
                    catSum.paid += (item.paidAmount || 0);
                    catSum.concession += (item.concessionAmount || 0);
                    catSum.due += itemBalance;
                }
            });

            // Keep the same number of term columns as the backend row (so T2 can stay empty when due is on T3)
            const maxTermNum = Math.max(
                student.termDues?.length || 0,
                student.termDueDates?.length || 0,
                1,
                ...Object.keys(studentTermDues).map(Number)
            );
            const termDues = [];
            for (let i = 1; i <= maxTermNum; i++) {
                termDues.push(studentTermDues[i] || 0);
            }

            const batchTotalDue = Object.values(breakdown.yearDues || {}).reduce((sum, d) => sum + Number(d || 0), 0);

            let activeDue = 0;
            [catSums.academic, catSums.hostel, catSums.transport].forEach(catSum => {
                Object.values(catSum.termsMap).forEach(term => {
                    if (term.isActiveTerm) {
                        activeDue += (term.balance || 0);
                    }
                });
            });

            const currentSelectedYr = parseInt(filters.year, 10) || Number(student.current_year || 1);
            let prevDueCalc = 0;
            if (breakdown.yearDues && Object.keys(breakdown.yearDues).some(y => Number(y) < currentSelectedYr)) {
                Object.entries(breakdown.yearDues).forEach(([yrStr, yrDue]) => {
                    const yrNum = Number(yrStr);
                    if (yrNum < currentSelectedYr) {
                        prevDueCalc += (Number(yrDue) || 0);
                    }
                });
            } else if (student.yearDues && Object.keys(student.yearDues).some(y => Number(y) < currentSelectedYr)) {
                Object.entries(student.yearDues).forEach(([yrStr, yrDue]) => {
                    const yrNum = Number(yrStr);
                    if (yrNum < currentSelectedYr) {
                        prevDueCalc += (Number(yrDue) || 0);
                    }
                });
            } else {
                prevDueCalc = Number(student.previousDue) || 0;
            }
            const previousDue = Math.max(0, prevDueCalc);
            const totalActiveDue = Math.max(0, activeDue + previousDue);

            const termsSum = termDues.reduce((a, b) => a + Number(b || 0), 0);
            const dueAmount = reportMode === 'batch'
                ? batchTotalDue
                : Math.max(0, previousDue + termsSum);

            const finalizeCategoryClient = (summary) => {
                if (summary.total === 0 && summary.paid === 0 && summary.concession === 0 && summary.due === 0) {
                    return null;
                }
                const terms = Object.values(summary.termsMap).sort((a, b) => a.termNumber - b.termNumber);
                return {
                    total: summary.total,
                    paid: summary.paid,
                    concession: summary.concession,
                    due: summary.due,
                    terms
                };
            };

            const rebuiltGroupedFeeDetails = {
                academic: finalizeCategoryClient(catSums.academic),
                hostel: finalizeCategoryClient(catSums.hostel),
                transport: finalizeCategoryClient(catSums.transport)
            };
            ['academic', 'hostel', 'transport'].forEach(catKey => {
                const origCat = student.groupedFeeDetails?.[catKey];
                const prev = origCat?.previousDue || 0;
                if (rebuiltGroupedFeeDetails[catKey]) {
                    rebuiltGroupedFeeDetails[catKey].previousDue = prev;
                } else if (prev > 0) {
                    rebuiltGroupedFeeDetails[catKey] = {
                        total: 0,
                        paid: 0,
                        concession: 0,
                        due: 0,
                        previousDue: prev,
                        terms: []
                    };
                }
            });

            const feeDetailsArray = hasFeeHeadFilter
                ? Object.entries(feeDetailsMap).map(([headId, detail]) => ({
                    headId,
                    headName: detail.headName || 'Unknown',
                    headCode: detail.headCode || '',
                    total: detail.total || 0,
                    paid: detail.paid || 0,
                    due: detail.due || 0
                }))
                : student.feeDetailsArray;

            return {
                ...student,
                totalFee: hasFeeHeadFilter ? totalFee : student.totalFee,
                paidAmount,
                concessionAmount,
                dueAmount,
                previousDue,
                activeDue: totalActiveDue,
                termDues,
                yearDues: breakdown.yearDues,
                feeHeadYearBreakdown: breakdown.feeHeadYearBreakdown,
                groupedFeeDetails: rebuiltGroupedFeeDetails,
                ...(hasFeeHeadFilter ? { feeDetailsArray } : {})
            };
        });
    }, [sortedData, excludeScholarship, selectedFeeHeadIds, feeHeads, filters.year, receiptSettings]);

    const feeHeadFilterOptions = React.useMemo(() => (
        [...feeHeads]
            .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
            .map(fh => ({
                value: String(fh._id),
                label: fh.code ? `${fh.name} (${fh.code})` : fh.name
            }))
    ), [feeHeads]);

    // Filter Logic - exclude students who have no demands (totalFee === 0)
    const filteredData = React.useMemo(() => {
        return processedData.filter(student => Number(student.totalFee || 0) > 0);
    }, [processedData]);

    const maxTerms = React.useMemo(() => {
        if (!filteredData || filteredData.length === 0) return 1;
        const counts = filteredData.map(st => st.termDues?.length || 0);
        return Math.max(1, ...counts);
    }, [filteredData]);

    const batchYearsList = React.useMemo(() => {
        if (reportMode !== 'batch') return [];
        let maxYear = 4;
        const resolvedMax = getMaxYearsForCourseAndBranches(filters.college, filters.course, filters.branch);
        if (resolvedMax > 0) {
            maxYear = resolvedMax;
        } else if (filters.course && courseYears[filters.course]) {
            maxYear = Number(courseYears[filters.course]) || 4;
        } else if (filteredData && filteredData.length > 0) {
            let maxFound = 1;
            filteredData.forEach(st => {
                if (st.yearDues) {
                    Object.keys(st.yearDues).forEach(y => {
                        if (Number(y) > maxFound) maxFound = Number(y);
                    });
                }
                if (st.current_year && Number(st.current_year) > maxFound) {
                    maxFound = Number(st.current_year);
                }
            });
            maxYear = Math.max(maxFound, 2);
        }
        const years = [];
        for (let i = 1; i <= maxYear; i++) {
            years.push(i);
        }
        return years;
    }, [reportMode, filters.college, filters.course, filters.branch, metadata, courseYears, filteredData]);

    const batchYearDueTotals = React.useMemo(() => {
        if (reportMode !== 'batch') return {};
        const totals = {};
        const restrictToCurrentYear = receiptSettings?.showCardsUpToCurrentYear !== false;
        batchYearsList.forEach(y => { totals[y] = 0; });
        filteredData.forEach(student => {
            const studentCurrentYear = Number(student.current_year || 1);
            batchYearsList.forEach(y => {
                if (restrictToCurrentYear && Number(y) > studentCurrentYear) return;
                totals[y] += (student.yearDues?.[y] || 0);
            });
        });
        return totals;
    }, [reportMode, batchYearsList, filteredData, receiptSettings]);

    const totalColSpan = React.useMemo(() => {
        return reportMode === 'batch' ? (7 + batchYearsList.length) : (11 + maxTerms);
    }, [reportMode, batchYearsList.length, maxTerms]);

    const isAllYearsSelected = React.useMemo(() => {
        const y = filters.year;
        if (!y || y === '' || y === 'All Years' || y === 'All' || (Array.isArray(y) && (y.length === 0 || y.includes('All Years')))) {
            return true;
        }
        if (filteredData && filteredData.length > 0) {
            const distinctYears = new Set(filteredData.map(st => st.current_year || st.year).filter(Boolean));
            if (distinctYears.size > 1) {
                return true;
            }
        }
        return false;
    }, [filters.year, filteredData]);

    const termHeaderDates = React.useMemo(() => {
        if (isAllYearsSelected || !filteredData || filteredData.length === 0) return [];
        const dateCounts = {};
        filteredData.forEach(st => {
            (st.termDueDates || []).forEach((d, i) => {
                if (!d) return;
                const termIdx = i + 1;
                if (!dateCounts[termIdx]) dateCounts[termIdx] = {};
                const key = new Date(d).toISOString().slice(0, 10);
                dateCounts[termIdx][key] = (dateCounts[termIdx][key] || 0) + 1;
            });
        });
        const result = [];
        for (let i = 1; i <= maxTerms; i++) {
            if (dateCounts[i]) {
                const best = Object.entries(dateCounts[i]).sort((a, b) => b[1] - a[1])[0];
                const dt = new Date(best[0]);
                result.push(!isNaN(dt.getTime()) ? dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : null);
            } else {
                result.push(null);
            }
        }
        return result;
    }, [filteredData, maxTerms, isAllYearsSelected]);

    const printFilterSummary = React.useMemo(() => {
        const campusId = filters.campusId !== 'all' ? filters.campusId : topFilters.campusId;
        const campusName = campusId && campusId !== 'all'
            ? (campuses.find((c) => String(c.id) === String(campusId))?.name || campusId)
            : 'All Campuses';
        const academicYear = filters.batch || topFilters.batch || 'All Academic Years';
        const feeHeadLabels = selectedFeeHeadIds.length > 0
            ? feeHeads
                .filter((fh) => selectedFeeHeadIds.includes(String(fh._id)))
                .map((fh) => (fh.code ? `${fh.name} (${fh.code})` : fh.name))
                .join(', ')
            : 'All Fee Heads';

        return [
            { label: 'Campus', value: campusName },
            { label: 'Academic Year', value: academicYear },
            { label: 'College', value: filters.college || 'All' },
            { label: 'Course', value: filters.course || 'All' },
            { label: 'Branch', value: filters.branch?.length ? filters.branch.join(', ') : 'All' },
            { label: 'Year', value: (Array.isArray(filters.year) ? filters.year.join(', ') : filters.year) || 'All Years' },
            { label: 'Quota', value: filters.quota?.length ? filters.quota.join(', ') : 'All' },
            { label: 'Student Status', value: Array.isArray(filters.studentStatus) ? (filters.studentStatus.length === studentStatuses.length && studentStatuses.length > 0 ? 'All Statuses' : filters.studentStatus.join(', ') || 'All') : (filters.studentStatus || 'All') },
            { label: 'Fee Heads', value: feeHeadLabels },
            { label: 'Scholarship Mode', value: excludeScholarship ? 'Without Sch' : 'With Sch' },
            { label: 'Search', value: searchTerm.trim() || '—' },
            { label: 'Students in Report', value: String(filteredData?.length || 0) },
        ];
    }, [
        filters,
        topFilters,
        campuses,
        selectedFeeHeadIds,
        feeHeads,
        excludeScholarship,
        searchTerm,
        filteredData,
    ]);

    // Pagination Logic
    const totalPages = Math.ceil(filteredData.length / itemsPerPage);
    const paginatedData = filteredData.slice(
        (currentPage - 1) * itemsPerPage,
        currentPage * itemsPerPage
    );

    const totalDue = filteredData.reduce((acc, curr) => acc + (curr.dueAmount || 0), 0);
    const totalCollected = filteredData.reduce((acc, curr) => acc + (curr.paidAmount || 0), 0);
    const totalActiveDue = filteredData.reduce((acc, curr) => acc + (curr.activeDue || 0), 0);
    const totalFee = filteredData.reduce((acc, curr) => acc + (curr.totalFee || 0), 0);
    const totalConcession = filteredData.reduce((acc, curr) => acc + (curr.concessionAmount || 0), 0);
    const totalStudents = filteredData.length;

    // Scholarship breakdowns for Fee & Collected amounts
    const totalFeeSch = filteredData.reduce((acc, curr) => {
        const isSch = String(curr.scholarshipStatus).toLowerCase() === 'eligible';
        return acc + (isSch ? (curr.totalFee || 0) : 0);
    }, 0);
    const totalFeeNonSch = totalFee - totalFeeSch;

    const totalCollectedSch = filteredData.reduce((acc, curr) => {
        const isSch = String(curr.scholarshipStatus).toLowerCase() === 'eligible';
        return acc + (isSch ? (curr.paidAmount || 0) : 0);
    }, 0);
    const totalCollectedNonSch = totalCollected - totalCollectedSch;

    // Scholarship counts for the selected year dataset
    const scholarshipEligibleCount = filteredData.filter(s => String(s.scholarshipStatus).toLowerCase() === 'eligible').length;
    const scholarshipIneligibleCount = totalStudents - scholarshipEligibleCount;

    const termBalances = React.useMemo(() => {
        const totals = Array.from({ length: maxTerms }, () => 0);
        filteredData.forEach(student => {
            (student.termDues || []).forEach((due, idx) => {
                if (idx < maxTerms) {
                    totals[idx] += (due || 0);
                }
            });
        });
        return totals;
    }, [filteredData, maxTerms]);

    return (
        <div className="flex h-screen font-sans overflow-hidden" style={{ backgroundColor: 'var(--background)', color: 'var(--text-primary)' }}>
            <Sidebar />

            <div className="flex-1 flex flex-col h-full overflow-hidden">
                <main className="flex-1 overflow-y-auto p-6 scrollbar-thin">
                    <header className="mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
                        <div>
                            <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
                                <FileText className="text-gray-800" size={24} /> Student Due Reports
                            </h1>
                            <p className="text-sm text-gray-500 mt-1">View pending fees and generate reports.</p>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto items-center">
                            {/* Report Mode Toggle Switch */}
                            <div className="flex bg-gray-100 p-0.5 rounded-lg border border-gray-200">
                                <button
                                    type="button"
                                    onClick={() => handleReportModeChange('academicYear')}
                                    className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all ${reportMode === 'academicYear' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}
                                >
                                    Academic Year Wise
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleReportModeChange('batch')}
                                    className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all ${reportMode === 'batch' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}
                                >
                                    Batch Wise
                                </button>
                            </div>

                            {/* Top Right Filters */}
                            <select
                                className="bg-white border border-gray-200 text-gray-900 text-xs rounded focus:ring-2 focus:ring-blue-500 focus:border-transparent block px-3 py-2 shadow-sm font-semibold"
                                value={topFilters.campusId}
                                onChange={handleTopCampusChange}
                            >
                                <option value="all">All Campuses</option>
                                {campuses.map((campus) => (
                                    <option key={campus.id} value={campus.id}>{campus.name}</option>
                                ))}
                            </select>
                            {reportMode === 'batch' ? (
                                <select
                                    className="bg-white border border-gray-200 text-gray-900 text-xs rounded focus:ring-2 focus:ring-blue-500 focus:border-transparent block px-3 py-2 shadow-sm font-semibold"
                                    value={filters.batch}
                                    onChange={handleBatchSelectChange}
                                >
                                    <option value="">All Batches</option>
                                    {batches.map(b => (
                                        <option key={b} value={b}>
                                            Batch {b}
                                        </option>
                                    ))}
                                </select>
                            ) : (
                                <select
                                    className="bg-white border border-gray-200 text-gray-900 text-xs rounded focus:ring-2 focus:ring-blue-500 focus:border-transparent block px-3 py-2 shadow-sm font-semibold"
                                    value={topFilters.batch}
                                    onChange={handleTopBatchChange}
                                >
                                    <option value="">All Academic Years</option>
                                    {academicYears.map(year => (
                                        <option key={year} value={year}>
                                            {year} {currentAcademicYear === year ? '(Current)' : ''}
                                        </option>
                                    ))}
                                </select>
                            )}
                            <button
                                onClick={() => setShowPrintModal(true)}
                                disabled={reportData.length === 0 || loading}
                                className="bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded text-xs px-4 py-2 shadow-sm transition flex items-center justify-center gap-2 disabled:opacity-50 whitespace-nowrap h-full sm:h-9"
                                title="Print Overall Report"
                            >
                                <Printer size={14} /> Print Report
                            </button>
                        </div>
                    </header>
                    {/* Tabs Switcher */}
                    <div className="flex border-b border-gray-200 mb-6 shrink-0 bg-white p-1 rounded-lg">
                        <button
                            onClick={() => setActiveTab('report')}
                            className={`pb-2.5 pt-2 px-4 font-bold text-xs border-b-2 transition ${activeTab === 'report' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
                        >
                            Dues Report Grid
                        </button>
                        <button
                            onClick={() => setActiveTab('collegeWise')}
                            className={`pb-2.5 pt-2 px-4 font-bold text-xs border-b-2 transition ${activeTab === 'collegeWise' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
                        >
                            College Wise Dues
                        </button>
                        <button
                            onClick={() => setActiveTab('guide')}
                            className={`pb-2.5 pt-2 px-4 font-bold text-xs border-b-2 transition ${activeTab === 'guide' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
                        >
                            Dues Calculation Guide
                        </button>
                    </div>

                    {activeTab === 'report' && (
                        <div className="max-w-[1600px] mx-auto space-y-4">

                         {/* Stats Cards */}
                         <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-4">
                             <div className="bg-white border border-gray-200 rounded-lg shadow-sm p-4 hover:shadow-md transition">
                                 <div>
                                     <div className="flex items-center gap-1.5">
                                         <Users className="text-blue-600" size={14} />
                                         <p className="text-xs text-gray-600 uppercase font-semibold">Total Students</p>
                                     </div>
                                     <p className="text-2xl font-bold text-gray-900 mt-1">{totalStudents}</p>
                                     <p className="text-[10px] text-gray-500 mt-1 font-semibold">
                                          Sch: <span className="text-blue-600 font-bold">{scholarshipEligibleCount}</span> | Non-Sch: <span className="text-gray-700 font-bold">{scholarshipIneligibleCount}</span>
                                      </p>
                                 </div>
                             </div>

                             <div className="bg-white border border-gray-200 rounded-lg shadow-sm p-4 hover:shadow-md transition">
                                 <div>
                                     <div className="flex items-center gap-1.5">
                                         <BookOpen className="text-purple-600" size={14} />
                                         <p className="text-xs text-gray-600 uppercase font-semibold">Total Fee</p>
                                     </div>
                                     <p className="text-2xl font-bold text-gray-900 mt-1">₹{totalFee.toLocaleString('en-IN')}</p>
                                     <p className="text-[10px] text-gray-500 mt-1 font-semibold">
                                         Sch: <span className="text-purple-600 font-bold">₹{totalFeeSch.toLocaleString('en-IN')}</span> | Non: <span className="text-gray-700 font-bold">₹{totalFeeNonSch.toLocaleString('en-IN')}</span>
                                     </p>
                                 </div>
                              </div>

                             <div className="bg-white border border-gray-200 rounded-lg shadow-sm p-4 hover:shadow-md transition">
                                 <div>
                                     <div className="flex items-center gap-1.5">
                                         <Percent className="text-amber-600" size={14} />
                                         <p className="text-xs text-gray-600 uppercase font-semibold">Concessions</p>
                                     </div>
                                     <p className="text-2xl font-bold text-gray-900 mt-1">
                                         ₹{totalConcession.toLocaleString('en-IN')}
                                     </p>
                                 </div>
                             </div>

                             <div className="bg-white border border-gray-200 rounded-lg shadow-sm p-4 hover:shadow-md transition">
                                 <div>
                                     <div className="flex items-center gap-1.5">
                                         <Wallet className="text-green-600" size={14} />
                                         <p className="text-xs text-gray-600 uppercase font-semibold">Total Collected</p>
                                     </div>
                                     <p className="text-2xl font-bold text-gray-900 mt-1">
                                         ₹{totalCollected.toLocaleString('en-IN')}
                                     </p>
                                     <p className="text-[10px] text-gray-500 mt-1 font-semibold">
                                         Sch: <span className="text-green-600 font-bold">₹{totalCollectedSch.toLocaleString('en-IN')}</span> | Non: <span className="text-gray-700 font-bold">₹{totalCollectedNonSch.toLocaleString('en-IN')}</span>
                                     </p>
                                 </div>
                              </div>

                             <div className="bg-white border border-gray-200 rounded-lg shadow-sm p-4 hover:shadow-md transition">
                                 <div>
                                     <div className="flex items-center gap-1.5">
                                         <Clock className="text-amber-600" size={14} />
                                         <p className="text-xs text-gray-600 uppercase font-semibold">Active Due</p>
                                     </div>
                                     <p className="text-2xl font-bold text-amber-600 mt-1">₹{totalActiveDue.toLocaleString('en-IN')}</p>
                                 </div>
                             </div>

                             <div className="bg-white border border-gray-200 rounded-lg shadow-sm p-4 hover:shadow-md transition">
                                 <div>
                                     <div className="flex items-center gap-1.5">
                                         <AlertCircle className="text-red-600" size={14} />
                                         <p className="text-xs text-gray-600 uppercase font-semibold">Total Due</p>
                                     </div>
                                     <p className="text-2xl font-bold text-red-600 mt-1">₹{totalDue.toLocaleString('en-IN')}</p>
                                 </div>
                             </div>
                         </div>

                        {/* Term-wise / Year-wise Outstanding Balances Stats Bar */}
                        {reportMode === 'batch' ? (
                            batchYearsList.length > 0 && (
                                <div className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-${Math.min(batchYearsList.length, 4)} gap-4`}>
                                    {batchYearsList.map((yr) => {
                                        const bal = batchYearDueTotals[yr] || 0;
                                        return (
                                            <div key={yr} className="bg-white border border-gray-200 rounded-lg shadow-sm p-4 hover:shadow-md transition">
                                                <div className="flex items-center justify-between">
                                                    <div>
                                                        <p className="text-xs text-gray-600 uppercase font-semibold">Year {yr} Due</p>
                                                        <p className={`text-2xl font-bold mt-1 ${bal > 0 ? 'text-red-600' : 'text-gray-900'}`}>₹{bal.toLocaleString('en-IN')}</p>
                                                    </div>
                                                    <div className="bg-blue-100 p-3 rounded-lg">
                                                        <DollarSign className="text-blue-600" size={24} />
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )
                        ) : (
                            maxTerms > 0 && (
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                                    {termBalances.map((bal, idx) => (
                                        <div key={idx} className="bg-white border border-gray-200 rounded-lg shadow-sm p-4 hover:shadow-md transition">
                                            <div className="flex items-center justify-between">
                                                <div>
                                                    <p className="text-xs text-gray-600 uppercase font-semibold">Term {idx + 1} Balance</p>
                                                    <p className="text-2xl font-bold text-gray-900 mt-1">₹{bal.toLocaleString('en-IN')}</p>
                                                </div>
                                                <div className="bg-indigo-100 p-3 rounded-lg">
                                                    <DollarSign className="text-indigo-600" size={24} />
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )
                        )}

                        {/* Control Bar: Filters & Search */}
                        <div className="bg-white border border-gray-200 rounded shadow-sm p-4 space-y-3">
                            {/* Row 1: Filters */}
                            <div className={`grid grid-cols-2 md:grid-cols-3 ${reportMode === 'batch' ? 'lg:grid-cols-6' : 'lg:grid-cols-7'} gap-3`}>
                                <div className="w-full text-left">
                                    <label className="text-[11px] font-bold text-gray-600 block mb-1 uppercase tracking-wider">College</label>
                                    <select
                                        className="bg-gray-50 border border-gray-300 text-gray-900 text-xs rounded focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5 font-semibold"
                                        value={filters.college}
                                        onChange={handleCollegeChange}
                                    >
                                        <option value="">Select College</option>
                                        {colleges.map(c => <option key={c} value={c}>{c}</option>)}
                                    </select>
                                </div>
                                <div className="w-full text-left">
                                    <label className="text-[11px] font-bold text-gray-600 block mb-1 uppercase tracking-wider">Course</label>
                                    <select
                                        className="bg-gray-50 border border-gray-300 text-gray-900 text-xs rounded focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5 font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                                        value={filters.course}
                                        onChange={handleCourseChange}
                                        disabled={!filters.college}
                                    >
                                        <option value="">Select Course</option>
                                        {courses.map(c => <option key={c} value={c}>{c}</option>)}
                                    </select>
                                </div>
                                <MultiSelectDropdown
                                    label="Branch"
                                    options={branches}
                                    selectedValues={filters.branch}
                                    onChange={handleBranchChange}
                                    disabled={!filters.course}
                                />
                                {reportMode !== 'batch' && (
                                    <div className="min-w-[120px] flex-1">
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Year</label>
                                        <select
                                            className="bg-slate-50 border border-slate-300 text-slate-800 text-xs rounded-lg focus:ring-blue-500 focus:border-blue-500 block w-full p-2.5 font-medium"
                                            value={filters.year}
                                            onChange={e => setFilters({ ...filters, year: e.target.value })}
                                            disabled={!filters.course || availableYears.length === 0}
                                        >
                                            {availableYears.length === 0 ? (
                                                <option value="" disabled>Select Year</option>
                                            ) : (
                                                availableYears.map(y => (
                                                    <option key={y} value={y}>{y}</option>
                                                ))
                                            )}
                                        </select>
                                    </div>
                                )}
                                <MultiSelectDropdown
                                    label="Quota"
                                    options={quotas || []}
                                    selectedValues={filters.quota}
                                    onChange={val => setFilters({ ...filters, quota: val })}
                                    disabled={!filters.course}
                                />
                                <MultiSelectDropdown
                                    label="Fee Head"
                                    options={feeHeadFilterOptions}
                                    selectedValues={selectedFeeHeadIds}
                                    onChange={setSelectedFeeHeadIds}
                                    disabled={feeHeadFilterOptions.length === 0}
                                />
                                <MultiSelectDropdown
                                    label="Student Status"
                                    options={studentStatuses}
                                    selectedValues={filters.studentStatus}
                                    onChange={val => setFilters({ ...filters, studentStatus: val })}
                                    disabled={studentStatuses.length === 0}
                                />
                            </div>

                            {/* Row 2: Actions */}
                            <div className="flex flex-wrap items-end gap-2 pt-1 border-t border-gray-100">
                                <button
                                    onClick={fetchReport}
                                    disabled={loading}
                                    className="text-white bg-blue-600 hover:bg-blue-700 font-medium rounded text-xs px-4 py-2.5 transition flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
                                >
                                    {loading ? '...' : 'Get Data'}
                                </button>

                                <div className="w-px h-8 bg-gray-200 mx-1 hidden sm:block"></div>

                                <div className="flex items-center gap-2 px-2.5 py-1 bg-gray-50 border border-gray-300 rounded shrink-0 select-none">
                                    <span className={`text-[10px] font-bold whitespace-nowrap transition-colors ${!excludeScholarship ? 'text-blue-700' : 'text-gray-400'}`}>With Sch</span>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={excludeScholarship}
                                        onClick={() => setExcludeScholarship(prev => !prev)}
                                        className={`relative inline-flex h-4 w-8 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-blue-400 focus:ring-offset-1 ${excludeScholarship ? 'bg-blue-600' : 'bg-gray-300'}`}
                                    >
                                        <span className={`inline-block h-3 w-3 rounded-full bg-white shadow transform transition-transform ${excludeScholarship ? 'translate-x-4' : 'translate-x-0.5'}`} />
                                    </button>
                                    <span className={`text-[10px] font-bold whitespace-nowrap transition-colors ${excludeScholarship ? 'text-blue-700' : 'text-gray-400'}`}>Without Sch</span>
                                </div>

                                <select
                                    className="bg-gray-50 border border-gray-300 text-gray-900 text-xs rounded focus:ring-blue-500 focus:border-blue-500 block w-16 p-2"
                                    value={itemsPerPage}
                                    onChange={(e) => { setItemsPerPage(Number(e.target.value)); setCurrentPage(1); }}
                                    title="Rows per page"
                                >
                                    <option value={10}>10</option>
                                    <option value={20}>20</option>
                                    <option value={50}>50</option>
                                    <option value={100}>100</option>
                                </select>

                                <div className="relative flex-1 min-w-[180px] max-w-sm">
                                    <div className="absolute inset-y-0 left-0 flex items-center pl-2 pointer-events-none">
                                        <Search size={14} className="text-gray-400" />
                                    </div>
                                    <input
                                        type="text"
                                        className="bg-gray-50 border border-gray-300 text-gray-900 text-xs rounded focus:ring-blue-500 focus:border-blue-500 block w-full pl-8 p-2"
                                        placeholder="Quick Search (Enter to fetch)..."
                                        value={searchTerm}
                                        onChange={e => { setSearchTerm(e.target.value); }}
                                        onKeyDown={(e) => e.key === 'Enter' && fetchReport()}
                                    />
                                </div>

                                <button
                                    onClick={exportToExcel}
                                    disabled={reportData.length === 0}
                                    className="text-gray-700 bg-gray-100 hover:bg-gray-200 border border-gray-300 font-medium rounded text-xs px-3 py-2 transition flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-50 shrink-0"
                                    title="Export to Excel"
                                >
                                    <Download size={14} />
                                </button>
                            </div>
                        </div>

                        {/* Results Table */}
                        <div className="bg-white border border-gray-200 rounded shadow-sm overflow-hidden flex flex-col min-h-[500px]">
                            <div className="overflow-auto flex-1 max-h-[calc(100vh-240px)] min-h-[420px]">
                                <table className="w-full text-left border-collapse text-xs">
                                    <thead className="bg-gray-50 border-b border-gray-200 sticky top-0 z-20 text-gray-600 font-semibold shadow-xs">
                                        {reportMode === 'batch' ? (
                                            <tr>
                                                <th className="p-2 w-10 text-center sticky top-0 bg-gray-50 z-20">#</th>
                                                <th 
                                                    className="p-2 w-32 min-w-[130px] cursor-pointer select-none hover:bg-gray-100 transition sticky top-0 bg-gray-50 z-20"
                                                    onClick={() => {
                                                        const dir = (sortField === 'pin_no' && sortDir === 'asc') ? 'desc' : 'asc';
                                                        setSortField('pin_no');
                                                        setSortDir(dir);
                                                    }}
                                                >
                                                    <div className="flex items-center gap-1">
                                                        Pin No {sortField === 'pin_no' && (sortDir === 'asc' ? '▲' : '▼')}
                                                    </div>
                                                </th>
                                                <th 
                                                    className="p-2 w-20 cursor-pointer select-none hover:bg-gray-100 transition sticky top-0 bg-gray-50 z-20"
                                                    onClick={() => {
                                                        const dir = (sortField === 'admission_number' && sortDir === 'asc') ? 'desc' : 'asc';
                                                        setSortField('admission_number');
                                                        setSortDir(dir);
                                                    }}
                                                >
                                                    <div className="flex items-center gap-1">
                                                        Adm No {sortField === 'admission_number' && (sortDir === 'asc' ? '▲' : '▼')}
                                                    </div>
                                                </th>
                                                <th 
                                                    className="p-2 cursor-pointer select-none hover:bg-gray-100 transition min-w-[180px] sticky top-0 bg-gray-50 z-20"
                                                    onClick={() => {
                                                        const dir = (sortField === 'student_name' && sortDir === 'asc') ? 'desc' : 'asc';
                                                        setSortField('student_name');
                                                        setSortDir(dir);
                                                    }}
                                                >
                                                    <div className="flex items-center gap-1">
                                                        Name {sortField === 'student_name' && (sortDir === 'asc' ? '▲' : '▼')}
                                                    </div>
                                                </th>
                                                <th className="p-2 min-w-[140px] text-gray-600 font-semibold sticky top-0 bg-gray-50 z-20">
                                                    Course / Branch
                                                </th>
                                                {batchYearsList.map(yr => (
                                                    <th 
                                                        key={yr}
                                                        className="p-2 text-right cursor-pointer select-none hover:bg-gray-100 transition bg-blue-50/50 bg-gray-50 min-w-[105px] sticky top-0 z-20"
                                                        onClick={() => {
                                                            const sKey = `year_${yr}`;
                                                            const dir = (sortField === sKey && sortDir === 'asc') ? 'desc' : 'asc';
                                                            setSortField(sKey);
                                                            setSortDir(dir);
                                                        }}
                                                    >
                                                        <div className="flex items-center justify-end gap-1">
                                                            Year {yr} Due {sortField === `year_${yr}` && (sortDir === 'asc' ? '▲' : '▼')}
                                                        </div>
                                                    </th>
                                                ))}
                                                <th 
                                                    className="p-2 text-right cursor-pointer select-none hover:bg-gray-100 transition min-w-[110px] sticky top-0 bg-gray-50 z-20"
                                                    onClick={() => {
                                                        const dir = (sortField === 'dueAmount' && sortDir === 'asc') ? 'desc' : 'asc';
                                                        setSortField('dueAmount');
                                                        setSortDir(dir);
                                                    }}
                                                >
                                                    <div className="flex items-center justify-end gap-1">
                                                        Overall Due {sortField === 'dueAmount' && (sortDir === 'asc' ? '▲' : '▼')}
                                                    </div>
                                                </th>
                                                <th className="p-2 text-center w-16 sticky top-0 bg-gray-50 z-20">Action</th>
                                            </tr>
                                        ) : (
                                            <tr>
                                                <th className="p-2 w-10 text-center sticky top-0 bg-gray-50 z-20">#</th>
                                                <th 
                                                    className="p-2 w-32 min-w-[130px] cursor-pointer select-none hover:bg-gray-100 transition sticky top-0 bg-gray-50 z-20"
                                                    onClick={() => {
                                                        const dir = (sortField === 'pin_no' && sortDir === 'asc') ? 'desc' : 'asc';
                                                        setSortField('pin_no');
                                                        setSortDir(dir);
                                                    }}
                                                >
                                                    <div className="flex items-center gap-1">
                                                        Pin No {sortField === 'pin_no' && (sortDir === 'asc' ? '▲' : '▼')}
                                                    </div>
                                                </th>
                                                <th 
                                                    className="p-2 w-20 cursor-pointer select-none hover:bg-gray-100 transition sticky top-0 bg-gray-50 z-20"
                                                    onClick={() => {
                                                        const dir = (sortField === 'admission_number' && sortDir === 'asc') ? 'desc' : 'asc';
                                                        setSortField('admission_number');
                                                        setSortDir(dir);
                                                    }}
                                                >
                                                    <div className="flex items-center gap-1">
                                                        Adm No {sortField === 'admission_number' && (sortDir === 'asc' ? '▲' : '▼')}
                                                    </div>
                                                </th>
                                                <th 
                                                    className="p-2 cursor-pointer select-none hover:bg-gray-100 transition min-w-[200px] sticky top-0 bg-gray-50 z-20"
                                                    onClick={() => {
                                                        const dir = (sortField === 'student_name' && sortDir === 'asc') ? 'desc' : 'asc';
                                                        setSortField('student_name');
                                                        setSortDir(dir);
                                                    }}
                                                >
                                                    <div className="flex items-center gap-1">
                                                        Name {sortField === 'student_name' && (sortDir === 'asc' ? '▲' : '▼')}
                                                    </div>
                                                </th>
                                                <th 
                                                    className="p-2 text-right cursor-pointer select-none hover:bg-gray-100 transition sticky top-0 bg-gray-50 z-20"
                                                    onClick={() => {
                                                        const dir = (sortField === 'totalFee' && sortDir === 'asc') ? 'desc' : 'asc';
                                                        setSortField('totalFee');
                                                        setSortDir(dir);
                                                    }}
                                                >
                                                    <div className="flex items-center justify-end gap-1">
                                                        Total Fee {sortField === 'totalFee' && (sortDir === 'asc' ? '▲' : '▼')}
                                                    </div>
                                                </th>
                                                <th 
                                                    className="p-2 text-right cursor-pointer select-none hover:bg-gray-100 transition sticky top-0 bg-gray-50 z-20"
                                                    onClick={() => {
                                                        const dir = (sortField === 'concessionAmount' && sortDir === 'asc') ? 'desc' : 'asc';
                                                        setSortField('concessionAmount');
                                                        setSortDir(dir);
                                                    }}
                                                >
                                                    <div className="flex items-center justify-end gap-1">
                                                        Concession {sortField === 'concessionAmount' && (sortDir === 'asc' ? '▲' : '▼')}
                                                    </div>
                                                </th>
                                                <th 
                                                    className="p-2 text-right cursor-pointer select-none hover:bg-gray-100 transition sticky top-0 bg-gray-50 z-20"
                                                    onClick={() => {
                                                        const dir = (sortField === 'paidAmount' && sortDir === 'asc') ? 'desc' : 'asc';
                                                        setSortField('paidAmount');
                                                        setSortDir(dir);
                                                    }}
                                                >
                                                    <div className="flex items-center justify-end gap-1">
                                                        Paid {sortField === 'paidAmount' && (sortDir === 'asc' ? '▲' : '▼')}
                                                    </div>
                                                </th>
                                                {/* Dynamic Term Headers */}
                                                {Array.from({ length: maxTerms }).map((_, i) => (
                                                    <th key={i} className="p-2 text-right text-gray-500 font-semibold bg-blue-50/50 bg-gray-50 w-28 sticky top-0 z-20">
                                                        <div>T{i + 1} Due</div>
                                                        {termHeaderDates[i] && (
                                                            <div className="text-[9px] font-normal text-gray-400 mt-0.5">{termHeaderDates[i]}</div>
                                                        )}
                                                    </th>
                                                ))}
                                                <th 
                                                    className="p-2 text-right cursor-pointer select-none hover:bg-gray-100 transition sticky top-0 bg-gray-50 z-20"
                                                    onClick={() => {
                                                        const dir = (sortField === 'previousDue' && sortDir === 'asc') ? 'desc' : 'asc';
                                                        setSortField('previousDue');
                                                        setSortDir(dir);
                                                    }}
                                                >
                                                    <div className="flex items-center justify-end gap-1">
                                                        Previous Due {sortField === 'previousDue' && (sortDir === 'asc' ? '▲' : '▼')}
                                                    </div>
                                                </th>
                                                <th 
                                                    className="p-2 text-right cursor-pointer select-none hover:bg-gray-100 transition sticky top-0 bg-gray-50 z-20"
                                                    onClick={() => {
                                                        const dir = (sortField === 'activeDue' && sortDir === 'asc') ? 'desc' : 'asc';
                                                        setSortField('activeDue');
                                                        setSortDir(dir);
                                                    }}
                                                >
                                                    <div className="flex items-center justify-end gap-1">
                                                        Active Due {sortField === 'activeDue' && (sortDir === 'asc' ? '▲' : '▼')}
                                                    </div>
                                                </th>
                                                <th 
                                                    className="p-2 text-right cursor-pointer select-none hover:bg-gray-100 transition sticky top-0 bg-gray-50 z-20"
                                                    onClick={() => {
                                                        const dir = (sortField === 'dueAmount' && sortDir === 'asc') ? 'desc' : 'asc';
                                                        setSortField('dueAmount');
                                                        setSortDir(dir);
                                                    }}
                                                >
                                                    <div className="flex items-center justify-end gap-1">
                                                        Due {sortField === 'dueAmount' && (sortDir === 'asc' ? '▲' : '▼')}
                                                    </div>
                                                </th>
                                                <th className="p-2 text-center w-16 sticky top-0 bg-gray-50 z-20">Action</th>
                                            </tr>
                                        )}
                                    </thead>
                                    <tbody className="divide-y divide-gray-100">
                                        {loading ? (
                                            Array.from({ length: 7 }).map((_, rIdx) => (
                                                <tr key={rIdx} className="animate-pulse border-b border-gray-100 bg-white">
                                                    <td className="p-3 text-center">
                                                        <div className="h-3.5 w-4 bg-slate-200 rounded mx-auto" />
                                                    </td>
                                                    <td className="p-3">
                                                        <div className="h-3.5 w-24 bg-slate-200 rounded" />
                                                    </td>
                                                    <td className="p-3">
                                                        <div className="h-3.5 w-20 bg-slate-200 rounded" />
                                                    </td>
                                                    <td className="p-3">
                                                        <div className="flex items-center gap-2">
                                                            <div className="w-5 h-5 rounded-full bg-slate-200 shrink-0" />
                                                            <div className="h-3.5 w-40 bg-slate-200 rounded" />
                                                        </div>
                                                    </td>
                                                    {reportMode === 'batch' ? (
                                                        <>
                                                            <td className="p-3">
                                                                <div className="h-3.5 w-28 bg-slate-200 rounded" />
                                                            </td>
                                                            {batchYearsList.map(yr => (
                                                                <td key={yr} className="p-3 text-right bg-blue-50/10">
                                                                    <div className="h-3.5 w-14 bg-slate-200 rounded ml-auto" />
                                                                </td>
                                                            ))}
                                                            <td className="p-3 text-right">
                                                                <div className="h-3.5 w-16 bg-rose-100/60 rounded ml-auto" />
                                                            </td>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <td className="p-3 text-right">
                                                                <div className="h-3.5 w-16 bg-slate-200 rounded ml-auto" />
                                                            </td>
                                                            <td className="p-3 text-right">
                                                                <div className="h-3.5 w-16 bg-purple-100/60 rounded ml-auto" />
                                                            </td>
                                                            <td className="p-3 text-right">
                                                                <div className="h-3.5 w-16 bg-emerald-100/60 rounded ml-auto" />
                                                            </td>
                                                            {Array.from({ length: maxTerms }).map((_, tIdx) => (
                                                                <td key={tIdx} className="p-3 text-right bg-blue-50/10">
                                                                    <div className="h-3.5 w-14 bg-slate-200 rounded ml-auto" />
                                                                </td>
                                                            ))}
                                                            <td className="p-3 text-right">
                                                                <div className="h-3.5 w-16 bg-rose-100/60 rounded ml-auto" />
                                                            </td>
                                                            <td className="p-3 text-right">
                                                                <div className="h-3.5 w-16 bg-amber-100/60 rounded ml-auto" />
                                                            </td>
                                                            <td className="p-3 text-right">
                                                                <div className="h-3.5 w-16 bg-rose-100/60 rounded ml-auto" />
                                                            </td>
                                                        </>
                                                    )}
                                                    <td className="p-3 text-center">
                                                        <div className="h-5 w-5 bg-slate-200 rounded-lg mx-auto" />
                                                    </td>
                                                </tr>
                                            ))
                                        ) : filteredData.length === 0 ? (
                                            <tr>
                                                <td colSpan={totalColSpan} className="text-center py-32">
                                                    {hasSearched ? (
                                                        <div className="text-gray-500">No records match your search.</div>
                                                    ) : (
                                                        <div className="flex flex-col items-center justify-center text-gray-400">
                                                            <Filter size={48} className="text-gray-200 mb-3" />
                                                            <p className="text-lg font-bold text-gray-500">No Data to Display</p>
                                                            <p className="text-sm mt-1">Please select filters or search above to view the report.</p>
                                                        </div>
                                                    )}
                                                </td>
                                            </tr>
                                        ) : (
                                            paginatedData.map((student, idx) => {
                                                const due = student.dueAmount || 0;
                                                const status = due <= 0 ? 'CLEARED' : 'PENDING';
                                                const isExpanded = expandedRow === student.admission_number;

                                                return (
                                                    <React.Fragment key={student.admission_number}>
                                                        <tr
                                                            className={`hover:bg-blue-50 transition cursor-pointer ${isExpanded ? 'bg-blue-50' : ''}`}
                                                            onClick={() => toggleRow(student.admission_number)}
                                                        >
                                                            <td className="p-2 text-center text-gray-400">{(currentPage - 1) * itemsPerPage + idx + 1}</td>
                                                            <td className="p-2 w-32 min-w-[130px] font-mono font-medium text-gray-600">{student.pin_no || '-'}</td>
                                                            <td className="p-2 font-mono text-gray-600">{student.admission_number || '-'}</td>
                                                            <td className="p-2 font-medium text-gray-900">
                                                                <div className="flex items-center gap-1.5">
                                                                    <span>{student.student_name}</span>
                                                                    {String(student.scholarshipStatus).toLowerCase() === 'eligible' && (
                                                                        <span className="bg-blue-100 text-blue-800 text-[9px] font-bold px-1.5 py-0.5 rounded tracking-wide shrink-0" title="Scholarship Eligible">
                                                                            Sch
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </td>
                                                            {reportMode === 'batch' ? (
                                                                <>
                                                                    <td className="p-2 text-gray-600 text-xs font-medium">
                                                                        {[student.course, student.branch].filter(Boolean).join(' - ') || '-'}
                                                                    </td>
                                                                    {batchYearsList.map(yr => {
                                                                        const yrNum = Number(yr);
                                                                        const restrictToCurrentYear = receiptSettings?.showCardsUpToCurrentYear !== false;
                                                                        const studentCurrentYear = Number(student.current_year || 1);
                                                                        const isFutureYear = restrictToCurrentYear && yrNum > studentCurrentYear;
                                                                        const yrDue = isFutureYear ? 0 : (student.yearDues?.[yr] || 0);
                                                                        return (
                                                                            <td key={yr} className="p-2 text-right bg-blue-50/5">
                                                                                {isFutureYear ? (
                                                                                    <div className="text-gray-300 italic text-[11px] select-none" title={`Student current year is ${studentCurrentYear}`}>—</div>
                                                                                ) : (
                                                                                    <div className={yrDue > 0 ? "font-bold text-red-600" : "text-gray-400"}>
                                                                                        ₹{yrDue.toLocaleString('en-IN')}
                                                                                    </div>
                                                                                )}
                                                                            </td>
                                                                        );
                                                                    })}
                                                                    <td className="p-2 text-right font-bold text-red-600">₹{due.toLocaleString('en-IN')}</td>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <td className="p-2 text-right text-gray-600">₹{(student.totalFee || 0).toLocaleString('en-IN')}</td>
                                                                    <td className="p-2 text-right text-purple-700 font-medium">₹{(student.concessionAmount || 0).toLocaleString('en-IN')}</td>
                                                                    <td className="p-2 text-right text-green-600 font-semibold">₹{(student.paidAmount || 0).toLocaleString('en-IN')}</td>
                                                                    {/* Dynamic Term Dues */}
                                                                    {Array.from({ length: maxTerms }).map((_, i) => {
                                                                        const dueVal = student.termDues?.[i] || 0;
                                                                        return (
                                                                            <td key={i} className="p-2 text-right text-gray-700 font-medium bg-blue-50/5">
                                                                                <div className={dueVal > 0 ? "font-bold text-red-600" : "text-gray-400"}>
                                                                                    ₹{dueVal.toLocaleString('en-IN')}
                                                                                </div>
                                                                            </td>
                                                                        );
                                                                    })}
                                                                    <td className="p-2 text-right font-medium">
                                                                        <div className={(student.previousDue || 0) > 0 ? "font-bold text-red-600" : "text-gray-400"}>
                                                                            ₹{(student.previousDue || 0).toLocaleString('en-IN')}
                                                                        </div>
                                                                    </td>
                                                                    <td className="p-2 text-right text-amber-600 font-bold">₹{(student.activeDue || 0).toLocaleString('en-IN')}</td>
                                                                    <td className="p-2 text-right font-bold text-red-600">₹{due.toLocaleString('en-IN')}</td>
                                                                </>
                                                            )}
                                                            <td className="p-2 text-center" onClick={e => e.stopPropagation()}>
                                                                <button
                                                                    onClick={() => handlePrintIndividual(student)}
                                                                    className="p-1 rounded text-gray-500 hover:text-blue-600 hover:bg-gray-100 transition"
                                                                    title="Print Dues Statement"
                                                                >
                                                                    <Printer size={14} />
                                                                </button>
                                                            </td>
                                                        </tr>
                                                        {isExpanded && (
                                                            <>
                                                                {reportMode === 'batch' ? (
                                                                    (() => {
                                                                        const breakdowns = (student.feeHeadYearBreakdown || []).filter(fh => (fh.totalDue || 0) > 0 || batchYearsList.some(yr => (fh.yearDues?.[yr] || 0) > 0));
                                                                        if (breakdowns.length === 0) {
                                                                            return (
                                                                                <tr className="bg-blue-50/15 border-b border-gray-100">
                                                                                    <td colSpan={totalColSpan} className="text-center py-2.5 text-xs text-gray-400 italic">
                                                                                        No outstanding fee head dues found.
                                                                                    </td>
                                                                                </tr>
                                                                            );
                                                                        }
                                                                        return (
                                                                            <>
                                                                                <tr className="bg-slate-100 text-gray-600 text-xs font-semibold border-t-2 border-b border-blue-200">
                                                                                    <th className="p-2 text-center text-blue-600 font-semibold">↳</th>
                                                                                    <th colSpan={4} className="p-2 text-left pl-3 text-gray-700 font-semibold">Fee Head</th>
                                                                                    {batchYearsList.map(yr => (
                                                                                        <th key={yr} className="p-2 text-right text-gray-700 font-semibold bg-blue-100/40">
                                                                                            Year {yr} Due
                                                                                        </th>
                                                                                    ))}
                                                                                    <th className="p-2 text-right text-gray-700 font-semibold">Overall Due</th>
                                                                                    <th className="p-2"></th>
                                                                                </tr>
                                                                                {breakdowns.map((fh, fIdx) => (
                                                                                    <tr key={fh.headId || fIdx} className="bg-blue-50/20 hover:bg-blue-50/35 border-b border-dashed border-gray-200 text-xs transition">
                                                                                        <td className="p-2 text-center text-blue-500 font-bold">↳</td>
                                                                                        <td colSpan={4} className="p-2 font-semibold text-gray-700 pl-3">
                                                                                            {fh.headName} {fh.headCode ? <span className="text-gray-400 font-normal">({fh.headCode})</span> : ''}
                                                                                        </td>
                                                                                        {batchYearsList.map(yr => {
                                                                                            const yrNum = Number(yr);
                                                                                            const restrictToCurrentYear = receiptSettings?.showCardsUpToCurrentYear !== false;
                                                                                            const studentCurrentYear = Number(student.current_year || 1);
                                                                                            const isFutureYear = restrictToCurrentYear && yrNum > studentCurrentYear;
                                                                                            const dVal = isFutureYear ? 0 : (fh.yearDues?.[yr] || 0);
                                                                                            return (
                                                                                                <td key={yr} className="p-2 text-right bg-blue-50/10">
                                                                                                    {isFutureYear ? (
                                                                                                        <span className="text-gray-300 italic text-[11px] select-none">—</span>
                                                                                                    ) : (
                                                                                                        <span className={dVal > 0 ? "font-bold text-red-600" : "text-gray-400"}>
                                                                                                            ₹{dVal.toLocaleString('en-IN')}
                                                                                                        </span>
                                                                                                    )}
                                                                                                </td>
                                                                                            );
                                                                                        })}
                                                                                        <td className="p-2 text-right font-bold text-red-600">
                                                                                            ₹{(fh.totalDue || 0).toLocaleString('en-IN')}
                                                                                        </td>
                                                                                        <td className="p-2"></td>
                                                                                    </tr>
                                                                                ))}
                                                                            </>
                                                                        );
                                                                    })()
                                                                ) : (
                                                                    (() => {
                                                                        const categories = [
                                                                            { key: 'academic', label: 'Academic Fees' },
                                                                            { key: 'hostel', label: 'Hostel Fee' },
                                                                            { key: 'transport', label: 'Transport Fee' }
                                                                        ].filter(c => student.groupedFeeDetails?.[c.key]);

                                                                        if (categories.length === 0) {
                                                                            return (
                                                                                <tr className="bg-blue-50/15 border-b border-gray-100">
                                                                                    <td colSpan={totalColSpan} className="text-center py-2.5 text-xs text-gray-400 italic">
                                                                                        No breakdown details found.
                                                                                    </td>
                                                                                </tr>
                                                                            );
                                                                        }

                                                                        return (
                                                                            <>
                                                                                <tr className="bg-slate-100 text-gray-600 text-xs font-semibold border-t-2 border-b border-blue-200">
                                                                                    <th className="p-2 text-center text-blue-600 font-semibold">↳</th>
                                                                                    <th colSpan={3} className="p-2 text-left pl-3 text-gray-700 font-semibold">Fee Category</th>
                                                                                    <th className="p-2 text-right text-gray-700 font-semibold">Total Fee</th>
                                                                                    <th className="p-2 text-right text-purple-800 font-semibold">Concession</th>
                                                                                    <th className="p-2 text-right text-green-700 font-semibold">Paid</th>
                                                                                    {Array.from({ length: maxTerms }).map((_, i) => (
                                                                                        <th key={i} className="p-2 text-right text-gray-700 font-semibold bg-blue-100/40">
                                                                                            <div>T{i + 1} Due</div>
                                                                                            {termHeaderDates[i] && (
                                                                                                <div className="text-[9px] font-normal text-slate-500 mt-0.5">{termHeaderDates[i]}</div>
                                                                                            )}
                                                                                        </th>
                                                                                    ))}
                                                                                    <th className="p-2 text-right text-gray-700 font-semibold">Previous Due</th>
                                                                                    <th className="p-2 text-right text-amber-700 font-semibold">Active Due</th>
                                                                                    <th className="p-2 text-right text-red-700 font-semibold">Due</th>
                                                                                    <th className="p-2"></th>
                                                                                </tr>
                                                                                {categories.map(cat => {
                                                                                    const catData = student.groupedFeeDetails[cat.key];
                                                                                    const catActiveDue = (catData.terms || []).reduce((acc, t) => acc + (t.isActiveTerm ? (t.balance || 0) : 0), 0);
                                                                                    return (
                                                                                        <tr key={cat.key} className="bg-blue-50/20 hover:bg-blue-50/35 border-b border-dashed border-gray-200 text-xs transition">
                                                                                            <td className="p-2 text-center text-blue-500 font-bold">↳</td>
                                                                                            <td colSpan={3} className="p-2 font-bold text-gray-700 pl-3">
                                                                                                {cat.label}
                                                                                            </td>
                                                                                            <td className="p-2 text-right text-gray-600">₹{catData.total.toLocaleString('en-IN')}</td>
                                                                                            <td className="p-2 text-right text-purple-700 font-medium">₹{catData.concession.toLocaleString('en-IN')}</td>
                                                                                            <td className="p-2 text-right text-green-600 font-semibold">₹{(catData.paid || 0).toLocaleString('en-IN')}</td>
                                                                                            {Array.from({ length: maxTerms }).map((_, i) => {
                                                                                                const termObj = (catData.terms || []).find(t => Number(t.termNumber) === (i + 1));
                                                                                                const termBalance = termObj ? (termObj.balance || 0) : 0;
                                                                                                const termTarget = termObj ? (termObj.termTarget || 0) : 0;
                                                                                                const termConc = termObj ? (termObj.concessionShare || 0) : 0;
                                                                                                const tDate = termObj?.dueDate ? new Date(termObj.dueDate) : null;
                                                                                                const fTermDate = tDate && !isNaN(tDate.getTime())
                                                                                                    ? tDate.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
                                                                                                    : null;

                                                                                                return (
                                                                                                    <td key={i} className="p-2 text-right text-gray-700 bg-blue-50/10">
                                                                                                        <div className={termBalance > 0 ? "font-bold text-red-600" : "text-gray-400"}>
                                                                                                            ₹{termBalance.toLocaleString('en-IN')}
                                                                                                        </div>
                                                                                                        {termTarget > 0 && (
                                                                                                            <div className="text-[9px] text-gray-400 font-normal mt-0.5">
                                                                                                                Target: ₹{termTarget.toLocaleString('en-IN')}
                                                                                                                {termConc > 0 && ` (Conc: ₹${termConc.toLocaleString('en-IN')})`}
                                                                                                            </div>
                                                                                                        )}
                                                                                                        {termBalance > 0 && fTermDate && (
                                                                                                            <div className="text-[9px] text-gray-400 font-normal font-mono mt-0.5">{fTermDate}</div>
                                                                                                        )}
                                                                                                    </td>
                                                                                                );
                                                                                            })}
                                                                                            <td className="p-2 text-right font-medium">
                                                                                                {Number(catData.previousDue || 0) > 0 ? (
                                                                                                    <span className="font-bold text-red-600">
                                                                                                        ₹{Number(catData.previousDue).toLocaleString('en-IN')}
                                                                                                    </span>
                                                                                                ) : (
                                                                                                    <span className="text-gray-400">₹0</span>
                                                                                                )}
                                                                                            </td>
                                                                                            <td className="p-2 text-right text-amber-600 font-bold">₹{catActiveDue.toLocaleString('en-IN')}</td>
                                                                                            <td className="p-2 text-right font-bold text-red-600">₹{catData.due.toLocaleString('en-IN')}</td>
                                                                                            <td className="p-2"></td>
                                                                                        </tr>
                                                                                    );
                                                                                })}
                                                                                {categories.length > 1 && (
                                                                                    <tr className="bg-slate-100/90 font-bold border-t-2 border-gray-300 text-xs">
                                                                                        <td className="p-2 text-center text-gray-600 font-bold">Total</td>
                                                                                        <td colSpan={3} className="p-2 font-bold text-gray-800 pl-3">Total Dues</td>
                                                                                        <td className="p-2 text-right text-gray-800">₹{(student.totalFee || 0).toLocaleString('en-IN')}</td>
                                                                                        <td className="p-2 text-right text-purple-700 font-medium">₹{(student.concessionAmount || 0).toLocaleString('en-IN')}</td>
                                                                                        <td className="p-2 text-right text-green-600 font-semibold">₹{(student.paidAmount || 0).toLocaleString('en-IN')}</td>
                                                                                        {Array.from({ length: maxTerms }).map((_, i) => (
                                                                                            <td key={i} className="p-2 text-right bg-blue-100/30">
                                                                                                <span className={(student.termDues?.[i] || 0) > 0 ? "font-bold text-red-600" : "text-gray-400"}>
                                                                                                    ₹{(student.termDues?.[i] || 0).toLocaleString('en-IN')}
                                                                                                </span>
                                                                                            </td>
                                                                                        ))}
                                                                                        <td className="p-2 text-right">
                                                                                            <span className={(student.previousDue || 0) > 0 ? "font-bold text-red-600" : "text-gray-400"}>
                                                                                                ₹{(student.previousDue || 0).toLocaleString('en-IN')}
                                                                                            </span>
                                                                                        </td>
                                                                                        <td className="p-2 text-right text-amber-600 font-bold">₹{(student.activeDue || 0).toLocaleString('en-IN')}</td>
                                                                                        <td className="p-2 text-right text-red-600 font-bold">₹{(student.dueAmount || 0).toLocaleString('en-IN')}</td>
                                                                                        <td className="p-2"></td>
                                                                                    </tr>
                                                                                )}
                                                                            </>
                                                                        );
                                                                    })()
                                                                )}
                                                            </>
                                                        )}
                                                    </React.Fragment>
                                                );
                                            })
                                        )}
                                    </tbody>
                                </table>
                            </div>

                            {/* Pagination Footer */}
                            {!loading && filteredData.length > 0 && (
                                <div className="bg-gray-50 border-t border-gray-200 p-2 flex items-center justify-between text-xs">
                                    <span className="text-gray-500">
                                        {((currentPage - 1) * itemsPerPage) + 1}-{Math.min(currentPage * itemsPerPage, filteredData.length)} of {filteredData.length}
                                    </span>
                                    <div className="flex gap-1">
                                        <button
                                            onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                                            disabled={currentPage === 1}
                                            className="px-2 py-1 border rounded bg-white hover:bg-gray-100 disabled:opacity-50"
                                        >
                                            Prev
                                        </button>
                                        <button
                                            onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                                            disabled={currentPage === totalPages}
                                            className="px-2 py-1 border rounded bg-white hover:bg-gray-100 disabled:opacity-50"
                                        >
                                            Next
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                    )}

                    {activeTab === 'collegeWise' && (
                        <CollegeWiseDuesView
                            data={collegeDuesData}
                            loading={collegeDuesLoading}
                            onRefresh={fetchCollegeDuesSummary}
                            academicYear={topFilters.batch}
                            searchTerm={collegeSearchTerm}
                            setSearchTerm={setCollegeSearchTerm}
                            onExportExcel={exportCollegeDuesToExcel}
                            onPrint={handlePrintCollegeDues}
                        />
                    )}

                    {activeTab === 'guide' && (
                        <DueCalculationGuide />
                    )}

                    {/* Print Options Modal */}
                    {showPrintModal && (
                        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-in fade-in duration-200">
                            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg border border-gray-200 overflow-hidden animate-in zoom-in-95 duration-200 relative">
                                <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
                                    <div className="flex items-center gap-2 text-gray-800">
                                        <Printer size={20} className="text-blue-600" />
                                        <h3 className="text-base font-bold">
                                            {reportMode === 'batch' ? 'Print Batch Due Report' : 'Print Active Due Report'}
                                        </h3>
                                    </div>
                                    <button
                                        onClick={() => !printGenerating && setShowPrintModal(false)}
                                        disabled={printGenerating}
                                        className="p-1 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition disabled:opacity-50"
                                    >
                                        <X size={18} />
                                    </button>
                                </div>

                                <div className="px-6 py-4 space-y-4 max-h-[70vh] overflow-y-auto">
                                    <div>
                                        <p className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-2">
                                            Selected Filters
                                        </p>
                                        <div className="rounded-xl border border-gray-200 bg-gray-50 overflow-hidden">
                                            <dl className="divide-y divide-gray-100">
                                                {printFilterSummary.map((row) => (
                                                    <div key={row.label} className="grid grid-cols-[140px_1fr] gap-2 px-3 py-2">
                                                        <dt className="text-[11px] font-semibold text-gray-500">{row.label}</dt>
                                                        <dd className="text-[11px] font-bold text-gray-900 break-words">{row.value}</dd>
                                                    </div>
                                                ))}
                                            </dl>
                                        </div>
                                    </div>

                                    <div className="p-4 bg-blue-50/50 rounded-xl border border-blue-100">
                                        <label className="flex items-start gap-3 cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={includePrintDetails}
                                                onChange={e => setIncludePrintDetails(e.target.checked)}
                                                disabled={printGenerating}
                                                className="mt-1 w-4 h-4 text-blue-600 rounded focus:ring-blue-500 cursor-pointer"
                                            />
                                            <div>
                                                <span className="text-xs font-bold text-gray-900 block">Include Detailed Fee Breakdown</span>
                                                <span className="text-[11px] text-gray-500 block mt-0.5">
                                                    Adds detailed fee head breakdowns for each student.
                                                </span>
                                            </div>
                                        </label>
                                    </div>
                                </div>

                                <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-gray-100 bg-white">
                                    <button
                                        onClick={() => setShowPrintModal(false)}
                                        disabled={printGenerating}
                                        className="px-4 py-2 text-xs font-bold text-gray-600 hover:bg-gray-100 rounded-lg transition disabled:opacity-50"
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        onClick={() => handleOverallPrint(includePrintDetails)}
                                        disabled={printGenerating || !filteredData?.length}
                                        className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow transition flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        <Printer size={14} />
                                        {printGenerating ? 'Preparing…' : 'Print Report'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </main>
            </div>
        </div>
    );
};

const CollegeWiseDuesView = ({
    data,
    loading,
    onRefresh,
    academicYear,
    searchTerm,
    setSearchTerm,
    onExportExcel,
    onPrint
}) => {
    const filteredColleges = React.useMemo(() => {
        if (!searchTerm) return data || [];
        const term = searchTerm.toLowerCase().trim();
        return (data || []).filter(c => (c.college || '').toLowerCase().includes(term));
    }, [data, searchTerm]);

    const totals = React.useMemo(() => {
        return (filteredColleges || []).reduce((acc, c) => ({
            students: acc.students + (Number(c.studentCount) || 0),
            academicTotal: acc.academicTotal + (Number(c.academic?.total) || 0),
            academicPaid: acc.academicPaid + (Number(c.academic?.paid) || 0),
            academicDue: acc.academicDue + (Number(c.academic?.due) || 0),
            transportTotal: acc.transportTotal + (Number(c.transport?.total) || 0),
            transportPaid: acc.transportPaid + (Number(c.transport?.paid) || 0),
            transportDue: acc.transportDue + (Number(c.transport?.due) || 0),
            hostelTotal: acc.hostelTotal + (Number(c.hostel?.total) || 0),
            hostelPaid: acc.hostelPaid + (Number(c.hostel?.paid) || 0),
            hostelDue: acc.hostelDue + (Number(c.hostel?.due) || 0),
            overallTotal: acc.overallTotal + (Number(c.overall?.total) || 0),
            overallPaid: acc.overallPaid + (Number(c.overall?.paid) || 0),
            overallDue: acc.overallDue + (Number(c.overall?.due) || 0)
        }), {
            students: 0,
            academicTotal: 0, academicPaid: 0, academicDue: 0,
            transportTotal: 0, transportPaid: 0, transportDue: 0,
            hostelTotal: 0, hostelPaid: 0, hostelDue: 0,
            overallTotal: 0, overallPaid: 0, overallDue: 0
        });
    }, [filteredColleges]);

    return (
        <div className="max-w-[1600px] mx-auto space-y-5 animate-in fade-in duration-200">
            {/* KPI Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {/* Academic Fees Card */}
                <div className="bg-white border border-blue-100 rounded-xl p-4 shadow-sm hover:shadow-md transition">
                    <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                            <div className="p-2 bg-blue-50 text-blue-700 rounded-lg">
                                <BookOpen size={16} />
                            </div>
                            <span className="text-xs font-bold text-gray-700 uppercase tracking-wider">Academic Fees</span>
                        </div>
                    </div>
                    <div className="space-y-1.5 pt-1">
                        <div className="flex justify-between text-xs">
                            <span className="text-gray-500 font-medium">Total Demand:</span>
                            <span className="font-bold text-gray-900">₹{totals.academicTotal.toLocaleString('en-IN')}</span>
                        </div>
                        <div className="flex justify-between text-xs">
                            <span className="text-gray-500 font-medium">Collected:</span>
                            <span className="font-bold text-emerald-600">₹{totals.academicPaid.toLocaleString('en-IN')}</span>
                        </div>
                        <div className="flex justify-between text-xs pt-1 border-t border-gray-100">
                            <span className="text-gray-700 font-bold">Total Due:</span>
                            <span className={`font-extrabold ${totals.academicDue > 0 ? 'text-red-600' : 'text-gray-500'}`}>
                                ₹{totals.academicDue.toLocaleString('en-IN')}
                            </span>
                        </div>
                    </div>
                </div>

                {/* Transport Fees Card */}
                <div className="bg-white border border-amber-100 rounded-xl p-4 shadow-sm hover:shadow-md transition">
                    <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                            <div className="p-2 bg-amber-50 text-amber-700 rounded-lg">
                                <Clock size={16} />
                            </div>
                            <span className="text-xs font-bold text-gray-700 uppercase tracking-wider">Transport Fees</span>
                        </div>
                    </div>
                    <div className="space-y-1.5 pt-1">
                        <div className="flex justify-between text-xs">
                            <span className="text-gray-500 font-medium">Total Demand:</span>
                            <span className="font-bold text-gray-900">₹{totals.transportTotal.toLocaleString('en-IN')}</span>
                        </div>
                        <div className="flex justify-between text-xs">
                            <span className="text-gray-500 font-medium">Collected:</span>
                            <span className="font-bold text-emerald-600">₹{totals.transportPaid.toLocaleString('en-IN')}</span>
                        </div>
                        <div className="flex justify-between text-xs pt-1 border-t border-gray-100">
                            <span className="text-gray-700 font-bold">Total Due:</span>
                            <span className={`font-extrabold ${totals.transportDue > 0 ? 'text-red-600' : 'text-gray-500'}`}>
                                ₹{totals.transportDue.toLocaleString('en-IN')}
                            </span>
                        </div>
                    </div>
                </div>

                {/* Hostel Fees Card */}
                <div className="bg-white border border-purple-100 rounded-xl p-4 shadow-sm hover:shadow-md transition">
                    <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                            <div className="p-2 bg-purple-50 text-purple-700 rounded-lg">
                                <Building2 size={16} />
                            </div>
                            <span className="text-xs font-bold text-gray-700 uppercase tracking-wider">Hostel Fees</span>
                        </div>
                    </div>
                    <div className="space-y-1.5 pt-1">
                        <div className="flex justify-between text-xs">
                            <span className="text-gray-500 font-medium">Total Demand:</span>
                            <span className="font-bold text-gray-900">₹{totals.hostelTotal.toLocaleString('en-IN')}</span>
                        </div>
                        <div className="flex justify-between text-xs">
                            <span className="text-gray-500 font-medium">Collected:</span>
                            <span className="font-bold text-emerald-600">₹{totals.hostelPaid.toLocaleString('en-IN')}</span>
                        </div>
                        <div className="flex justify-between text-xs pt-1 border-t border-gray-100">
                            <span className="text-gray-700 font-bold">Total Due:</span>
                            <span className={`font-extrabold ${totals.hostelDue > 0 ? 'text-red-600' : 'text-gray-500'}`}>
                                ₹{totals.hostelDue.toLocaleString('en-IN')}
                            </span>
                        </div>
                    </div>
                </div>

                {/* Overall Summary Card */}
                <div className="bg-gradient-to-br from-slate-900 to-slate-800 text-white rounded-xl p-4 shadow-sm hover:shadow-md transition">
                    <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                            <div className="p-2 bg-white/10 text-white rounded-lg">
                                <Wallet size={16} />
                            </div>
                            <span className="text-xs font-bold text-slate-200 uppercase tracking-wider">Overall Dues</span>
                        </div>
                        <span className="text-[11px] font-semibold px-2 py-0.5 bg-blue-500/30 text-blue-200 rounded-full border border-blue-400/30">
                            {totals.students} Students
                        </span>
                    </div>
                    <div className="space-y-1.5 pt-1">
                        <div className="flex justify-between text-xs text-slate-300">
                            <span>Total Fee:</span>
                            <span className="font-bold text-white">₹{totals.overallTotal.toLocaleString('en-IN')}</span>
                        </div>
                        <div className="flex justify-between text-xs text-slate-300">
                            <span>Collected:</span>
                            <span className="font-bold text-emerald-300">₹{totals.overallPaid.toLocaleString('en-IN')}</span>
                        </div>
                        <div className="flex justify-between text-xs pt-1 border-t border-white/10 text-white">
                            <span className="font-bold">Total Due:</span>
                            <span className="font-extrabold text-red-400 text-sm">
                                ₹{totals.overallDue.toLocaleString('en-IN')}
                            </span>
                        </div>
                    </div>
                </div>
            </div>

            {/* Table Container Card */}
            <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden font-sans">
                {/* Header Bar */}
                <div className="p-4 border-b border-gray-200 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-gray-50/50">
                    <div>
                        <h2 className="text-sm font-bold text-gray-800 flex items-center gap-2">
                            <Building2 size={16} className="text-blue-600" />
                            College-Wise Dues Breakdown
                        </h2>
                        <p className="text-[11px] text-gray-500 mt-0.5 font-medium">
                            Academic Year: <span className="font-bold text-blue-600">{academicYear || 'All Academic Years'}</span>
                            {' • '} Showing {filteredColleges.length} {filteredColleges.length === 1 ? 'College' : 'Colleges'}
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        {/* Search Input */}
                        <div className="relative">
                            <Search className="absolute left-3 top-2.5 text-gray-400" size={13} />
                            <input
                                type="text"
                                placeholder="Search college name..."
                                value={searchTerm}
                                onChange={e => setSearchTerm(e.target.value)}
                                className="pl-8 pr-3 py-1.5 text-xs border border-gray-300 rounded-lg focus:ring-1 focus:ring-blue-500 focus:border-blue-500 w-52 bg-white"
                            />
                            {searchTerm && (
                                <button
                                    onClick={() => setSearchTerm('')}
                                    className="absolute right-2 top-2 text-gray-400 hover:text-gray-600"
                                >
                                    <X size={12} />
                                </button>
                            )}
                        </div>

                        {/* Refresh Button */}
                        <button
                            type="button"
                            onClick={onRefresh}
                            disabled={loading}
                            className="p-1.5 text-xs text-gray-600 hover:text-blue-600 hover:bg-gray-100 rounded-lg border border-gray-200 transition disabled:opacity-50"
                            title="Refresh Summary"
                        >
                            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                        </button>

                        {/* Export to Excel */}
                        <button
                            type="button"
                            onClick={onExportExcel}
                            disabled={loading || filteredColleges.length === 0}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg text-xs px-3 py-1.5 shadow-sm transition flex items-center gap-1.5 disabled:opacity-50"
                        >
                            <Download size={13} /> Export Excel
                        </button>

                        {/* Print Report */}
                        <button
                            type="button"
                            onClick={onPrint}
                            disabled={loading || filteredColleges.length === 0}
                            className="bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-lg text-xs px-3 py-1.5 shadow-sm transition flex items-center gap-1.5 disabled:opacity-50"
                        >
                            <Printer size={13} /> Print Summary
                        </button>
                    </div>
                </div>

                {/* The Main College-Wise Table */}
                <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-320px)] min-h-[420px] scrollbar-thin">
                    <table className="w-full text-xs text-left border-collapse">
                        <thead className="sticky top-0 z-20 bg-slate-100 shadow-sm border-b border-gray-200">
                            {/* Group Header Row */}
                            <tr className="text-gray-700 font-bold border-b border-gray-200">
                                <th rowSpan={2} className="p-3 text-center w-12 bg-gray-50 border-r border-gray-200">#</th>
                                <th rowSpan={2} className="p-3 text-left min-w-[220px] bg-gray-50 border-r border-gray-200">College Name</th>
                                <th rowSpan={2} className="p-3 text-center w-24 bg-gray-50 border-r border-gray-200">Students</th>
                                <th colSpan={3} className="p-2.5 text-center bg-blue-50/80 text-blue-900 border-r border-blue-200 uppercase tracking-wider text-[11px]">Academic Fees</th>
                                <th colSpan={3} className="p-2.5 text-center bg-amber-50/80 text-amber-900 border-r border-amber-200 uppercase tracking-wider text-[11px]">Transport Fees</th>
                                <th colSpan={3} className="p-2.5 text-center bg-purple-50/80 text-purple-900 border-r border-purple-200 uppercase tracking-wider text-[11px]">Hostel Fees</th>
                                <th colSpan={3} className="p-2.5 text-center bg-slate-100 text-gray-900 uppercase tracking-wider text-[11px]">Overall Total</th>
                            </tr>
                            {/* Sub-Column Header Row */}
                            <tr className="text-gray-600 font-semibold border-b border-gray-200 text-[11px]">
                                <th className="p-2 text-right bg-blue-50/40 min-w-[95px]">Total</th>
                                <th className="p-2 text-right bg-blue-50/40 min-w-[95px] text-emerald-700">Collected</th>
                                <th className="p-2 text-right bg-blue-50/40 min-w-[95px] text-red-700 border-r border-blue-200">Due</th>

                                <th className="p-2 text-right bg-amber-50/40 min-w-[95px]">Total</th>
                                <th className="p-2 text-right bg-amber-50/40 min-w-[95px] text-emerald-700">Collected</th>
                                <th className="p-2 text-right bg-amber-50/40 min-w-[95px] text-red-700 border-r border-amber-200">Due</th>

                                <th className="p-2 text-right bg-purple-50/40 min-w-[95px]">Total</th>
                                <th className="p-2 text-right bg-purple-50/40 min-w-[95px] text-emerald-700">Collected</th>
                                <th className="p-2 text-right bg-purple-50/40 min-w-[95px] text-red-700 border-r border-purple-200">Due</th>

                                <th className="p-2 text-right bg-gray-50 min-w-[105px]">Total Fee</th>
                                <th className="p-2 text-right bg-gray-50 min-w-[105px] text-emerald-700">Collected</th>
                                <th className="p-2 text-right bg-gray-50 min-w-[105px] text-red-700 font-bold">Total Due</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {loading ? (
                                <tr>
                                    <td colSpan={15} className="py-20 text-center text-gray-500">
                                        <div className="flex flex-col items-center justify-center gap-3">
                                            <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
                                            <p className="text-xs font-semibold">Calculating college dues for {academicYear || 'selected academic year'}...</p>
                                        </div>
                                    </td>
                                </tr>
                            ) : filteredColleges.length === 0 ? (
                                <tr>
                                    <td colSpan={15} className="py-14 text-center text-gray-400 italic">
                                        No college fee records found for the selected academic year.
                                    </td>
                                </tr>
                            ) : (
                                filteredColleges.map((col, idx) => (
                                    <tr key={col.college || idx} className="hover:bg-blue-50/25 transition-colors">
                                        <td className="p-3 text-center text-gray-500 font-medium border-r border-gray-100">{idx + 1}</td>
                                        <td className="p-3 font-bold text-gray-900 border-r border-gray-100">
                                            {col.college}
                                        </td>
                                        <td className="p-3 text-center border-r border-gray-100">
                                            <span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded-full font-bold text-[11px]">
                                                {col.studentCount || 0}
                                            </span>
                                        </td>
                                        {/* Academic */}
                                        <td className="p-2.5 text-right font-medium text-gray-700">₹{(col.academic?.total || 0).toLocaleString('en-IN')}</td>
                                        <td className="p-2.5 text-right font-semibold text-emerald-600">₹{(col.academic?.paid || 0).toLocaleString('en-IN')}</td>
                                        <td className={`p-2.5 text-right border-r border-gray-100 ${(col.academic?.due || 0) > 0 ? 'font-bold text-red-600' : 'text-gray-400'}`}>
                                            ₹{(col.academic?.due || 0).toLocaleString('en-IN')}
                                        </td>
                                        {/* Transport */}
                                        <td className="p-2.5 text-right font-medium text-gray-700">₹{(col.transport?.total || 0).toLocaleString('en-IN')}</td>
                                        <td className="p-2.5 text-right font-semibold text-emerald-600">₹{(col.transport?.paid || 0).toLocaleString('en-IN')}</td>
                                        <td className={`p-2.5 text-right border-r border-gray-100 ${(col.transport?.due || 0) > 0 ? 'font-bold text-red-600' : 'text-gray-400'}`}>
                                            ₹{(col.transport?.due || 0).toLocaleString('en-IN')}
                                        </td>
                                        {/* Hostel */}
                                        <td className="p-2.5 text-right font-medium text-gray-700">₹{(col.hostel?.total || 0).toLocaleString('en-IN')}</td>
                                        <td className="p-2.5 text-right font-semibold text-emerald-600">₹{(col.hostel?.paid || 0).toLocaleString('en-IN')}</td>
                                        <td className={`p-2.5 text-right border-r border-gray-100 ${(col.hostel?.due || 0) > 0 ? 'font-bold text-red-600' : 'text-gray-400'}`}>
                                            ₹{(col.hostel?.due || 0).toLocaleString('en-IN')}
                                        </td>
                                        {/* Overall */}
                                        <td className="p-2.5 text-right font-bold text-gray-900">₹{(col.overall?.total || 0).toLocaleString('en-IN')}</td>
                                        <td className="p-2.5 text-right font-bold text-emerald-700">₹{(col.overall?.paid || 0).toLocaleString('en-IN')}</td>
                                        <td className={`p-2.5 text-right ${(col.overall?.due || 0) > 0 ? 'font-extrabold text-red-600' : 'text-gray-400'}`}>
                                            ₹{(col.overall?.due || 0).toLocaleString('en-IN')}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                        {/* Sticky Grand Total Footer */}
                        {!loading && filteredColleges.length > 0 && (
                            <tfoot className="sticky bottom-0 z-20 bg-slate-900 text-white font-bold text-xs shadow-lg">
                                <tr>
                                    <td colSpan={2} className="p-3 text-left pl-4 font-extrabold uppercase tracking-wider text-slate-100">
                                        Grand Total ({filteredColleges.length} Colleges)
                                    </td>
                                    <td className="p-3 text-center text-blue-300 font-extrabold">
                                        {totals.students}
                                    </td>
                                    {/* Academic */}
                                    <td className="p-2.5 text-right text-slate-200">₹{totals.academicTotal.toLocaleString('en-IN')}</td>
                                    <td className="p-2.5 text-right text-emerald-400">₹{totals.academicPaid.toLocaleString('en-IN')}</td>
                                    <td className="p-2.5 text-right text-red-400 font-extrabold border-r border-slate-700">₹{totals.academicDue.toLocaleString('en-IN')}</td>
                                    {/* Transport */}
                                    <td className="p-2.5 text-right text-slate-200">₹{totals.transportTotal.toLocaleString('en-IN')}</td>
                                    <td className="p-2.5 text-right text-emerald-400">₹{totals.transportPaid.toLocaleString('en-IN')}</td>
                                    <td className="p-2.5 text-right text-red-400 font-extrabold border-r border-slate-700">₹{totals.transportDue.toLocaleString('en-IN')}</td>
                                    {/* Hostel */}
                                    <td className="p-2.5 text-right text-slate-200">₹{totals.hostelTotal.toLocaleString('en-IN')}</td>
                                    <td className="p-2.5 text-right text-emerald-400">₹{totals.hostelPaid.toLocaleString('en-IN')}</td>
                                    <td className="p-2.5 text-right text-red-400 font-extrabold border-r border-slate-700">₹{totals.hostelDue.toLocaleString('en-IN')}</td>
                                    {/* Overall */}
                                    <td className="p-2.5 text-right text-white font-extrabold">₹{totals.overallTotal.toLocaleString('en-IN')}</td>
                                    <td className="p-2.5 text-right text-emerald-300 font-extrabold">₹{totals.overallPaid.toLocaleString('en-IN')}</td>
                                    <td className="p-2.5 text-right text-red-400 font-extrabold text-sm">₹{totals.overallDue.toLocaleString('en-IN')}</td>
                                </tr>
                            </tfoot>
                        )}
                    </table>
                </div>
            </div>
        </div>
    );
};

const DueCalculationGuide = () => {
    return (
        <div className="max-w-[1200px] mx-auto bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden font-sans p-8 space-y-8 animate-in fade-in duration-200">
            <div>
                <h2 className="text-xl font-bold text-gray-800">Complete Guide: Dues & Semester-Reference Term Calculations</h2>
                <p className="text-xs text-gray-500 mt-1 font-medium">Understand the logic, configuration, and calculations that drive outstanding balances and term schedules.</p>
            </div>

            {/* Grid 1: Total Due vs Active Due */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                
                {/* Total Due Info Card */}
                <div className="bg-red-50/20 border border-red-100 rounded-xl p-5 space-y-3">
                    <div className="flex items-center gap-2">
                        <span className="p-2 bg-red-100 text-red-700 rounded-lg font-bold text-sm">₹</span>
                        <h3 className="font-bold text-gray-855 text-sm">Total Due</h3>
                    </div>
                    <p className="text-xs text-gray-600 leading-relaxed font-medium">
                        <strong>Definition:</strong> The overall outstanding balance accumulated by the student across all assigned fees (Academic, Hostel, Transport).
                    </p>
                    <p className="text-xs text-gray-600 leading-relaxed font-medium">
                        <strong>Formula:</strong> <code>Total Fee - Paid Amount</code> (cannot go below 0).
                    </p>
                    <div className="text-[11px] text-red-700 bg-red-50 p-2.5 rounded-lg border border-red-200/50 font-medium">
                        <strong>Note:</strong> Total Due is completely independent of dates or payment term schedules. It simply shows the absolute remainder of unpaid balance for the academic year.
                    </div>
                </div>

                {/* Active Due Info Card */}
                <div className="bg-amber-50/20 border border-amber-100 rounded-xl p-5 space-y-3">
                    <div className="flex items-center gap-2">
                        <span className="p-2 bg-amber-100 text-amber-700 rounded-lg font-bold text-sm">⏰</span>
                        <h3 className="font-bold text-gray-855 text-sm">Active Due</h3>
                    </div>
                    <p className="text-xs text-gray-600 leading-relaxed font-medium">
                        <strong>Definition:</strong> The amount that is <strong>currently due or overdue</strong> as of today's date.
                    </p>
                    <p className="text-xs text-gray-600 leading-relaxed font-medium">
                        <strong>Formula:</strong> The sum of unpaid balances for all terms whose active date trigger has been reached.
                    </p>
                    <div className="text-[11px] text-amber-700 bg-amber-50 p-2.5 rounded-lg border border-amber-200/50 font-medium">
                        <strong>Due Date Trigger:</strong> A term's balance becomes "active" (due) only <strong>on or after</strong> its resolved due date.
                    </div>
                </div>

            </div>

            {/* Section 2: Semester-Reference Term Columns Alignment */}
            <div className="space-y-4">
                <h3 className="font-bold text-gray-800 text-sm flex items-center gap-1.5">
                    <span>📊</span> Semester-Reference Term Columns Alignment (T1, T2, T3)
                </h3>
                <p className="text-xs text-gray-600 leading-relaxed font-medium">
                    To keep all fee categories aligned in a unified report grid, term balances are dynamically mapped to columns based on their **Semester Reference** instead of raw sequential indices. This ensures columns represent standard semester-based payment windows (T1 & T2 for Semester 1, T3 for Semester 2).
                </p>

                <div className="overflow-x-auto border border-gray-200 rounded-lg">
                    <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-gray-50 border-b border-gray-200 font-semibold text-gray-600">
                            <tr>
                                <th className="p-3 w-1/4">Category</th>
                                <th className="p-3 w-1/4">T1 Column (Sem 1)</th>
                                <th className="p-3 w-1/4">T2 Column (Sem 1)</th>
                                <th className="p-3 w-1/4">T3 Column (Sem 2)</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 text-gray-700">
                            <tr>
                                <td className="p-3 font-semibold text-gray-900 bg-gray-50/50">Academic Fees</td>
                                <td className="p-3 font-medium">Term 1 (Semester 1 Reference)</td>
                                <td className="p-3 font-medium">Term 2 (Semester 1 Reference)</td>
                                <td className="p-3 font-medium">Term 3 (Semester 2 Reference)</td>
                            </tr>
                            <tr>
                                <td className="p-3 font-semibold text-gray-900 bg-gray-50/50">Transport Fees</td>
                                <td className="p-3 font-medium">Term 1 (Semester 1 Reference)</td>
                                <td className="p-3 font-medium text-gray-400 bg-gray-50/20">₹0 (No second Semester 1 term)</td>
                                <td className="p-3 font-medium">Term 2 (Semester 2 Reference)</td>
                            </tr>
                            <tr>
                                <td className="p-3 font-semibold text-gray-900 bg-gray-50/50">Hostel Fees</td>
                                <td className="p-3 font-medium">Term 1 (Semester 1 Reference)</td>
                                <td className="p-3 font-medium text-gray-400 bg-gray-50/20">₹0 (No second Semester 1 term)</td>
                                <td className="p-3 font-medium">Term 2 (Semester 2 Reference)</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Section 3: Due Dates Calculation Logic */}
            <div className="space-y-4">
                <h3 className="font-bold text-gray-800 text-sm flex items-center gap-1.5">
                    <span>⚙️</span> How Due Dates Are Resolved
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs text-gray-600 leading-relaxed font-medium">
                    <div className="p-4 bg-gray-50 border border-gray-100 rounded-xl space-y-2">
                        <strong className="text-gray-800 block text-xs">1. Fixed Due Dates</strong>
                        <p>
                            If a term's mode is set to <strong>Fixed</strong>, the system uses the exact date entered in the fee structure (e.g., <code>2024-10-15</code>).
                        </p>
                    </div>
                    <div className="p-4 bg-gray-50 border border-gray-100 rounded-xl space-y-2">
                        <strong className="text-gray-800 block text-xs">2. Offset-Based Due Dates</strong>
                        <p>
                            If a term's mode is set to <strong>Offset</strong>, the due date is calculated dynamically:
                            <br />
                            <code>Semester Start Date + Due Offset Days</code>.
                        </p>
                        <p className="text-[10px] text-gray-500 font-medium">
                            *Semester calendar start dates are defined under the Academic Calendar setup for each batch, course, branch, and college.
                        </p>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default DueReports;
