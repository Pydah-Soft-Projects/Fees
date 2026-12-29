import React, { useEffect, useMemo, useState } from 'react';
import { Download, FileText, Search, Loader2 } from 'lucide-react';
import * as XLSX from 'xlsx-js-style';
import Sidebar from './Sidebar';
import api from '../lib/api';

const fmtMoney = (val) =>
  Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

const StudentFeeStatement = () => {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [metadata, setMetadata] = useState({});
  const [colleges, setColleges] = useState([]);
  const [batches, setBatches] = useState([]);
  const [quotas, setQuotas] = useState([]);
  const [courseYears, setCourseYears] = useState({});

  const [college, setCollege] = useState('');
  const [course, setCourse] = useState('');
  const [branch, setBranch] = useState('');
  const [batch, setBatch] = useState('');
  const [quota, setQuota] = useState('');
  const [year, setYear] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api
      .get('/students/metadata')
      .then((res) => {
        if (!active) return;
        const meta = res.data?.hierarchy || res.data || {};
        const batchList = Array.isArray(res.data?.batches) ? res.data.batches : [];
        const quotaList = Array.isArray(res.data?.quotas)
          ? res.data.quotas
          : Array.isArray(res.data?.categories)
            ? res.data.categories
            : [];
        const collegeList = Object.keys(meta);
        setMetadata(meta);
        setColleges(collegeList);
        setBatches(batchList);
        setQuotas(quotaList);
        setCourseYears(res.data?.courseYears || {});
        if (collegeList.length === 1) {
          setCollege(collegeList[0]);
        }
      })
      .catch((err) => {
        console.error('Failed to load metadata:', err);
      });
    return () => {
      active = false;
    };
  }, []);

  const courseOptions = useMemo(() => {
    if (!college || !metadata[college]) return [];
    return Object.keys(metadata[college]).filter((k) => k !== 'college_id');
  }, [college, metadata]);

  const branchOptions = useMemo(() => {
    if (!college || !course || !metadata[college]?.[course]) return [];
    const node = metadata[college][course];
    return Array.isArray(node.branches) ? node.branches : [];
  }, [college, course, metadata]);

  const yearOptions = useMemo(() => {
    const count = Number(courseYears?.[course]) || 4;
    return Array.from({ length: count }, (_, idx) => idx + 1);
  }, [course, courseYears]);

  const handleCollegeChange = (val) => {
    setCollege(val);
    setCourse('');
    setBranch('');
  };

  const handleCourseChange = (val) => {
    setCourse(val);
    setBranch('');
  };

  const fetchStatement = async (e) => {
    if (e) e.preventDefault();
    setLoading(true);
    setError('');
    setHasLoaded(true);
    try {
      const courseNode = college && course ? metadata[college]?.[course] : null;
      const collegeId =
        courseNode?.college_id ||
        (college
          ? metadata[college]?.[Object.keys(metadata[college] || {})[0]]?.college_id
          : undefined);

      const params = {
        college: college || undefined,
        collegeId: collegeId || undefined,
        course: course || undefined,
        courseId: courseNode?.course_id || undefined,
        branch: branch || undefined,
        batch: batch || undefined,
        ...(quota ? { quota } : {}),
        year: year !== 'ALL' ? year : '',
        search: searchTerm.trim() || undefined,
        reportType: 'batch',
        studentStatus: 'all',
      };

      const res = await api.get('/reports/dues', { params });
      setStudents(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Failed to fetch student fee statement:', err);
      setError(err.response?.data?.message || 'Failed to load student fee statement.');
      setStudents([]);
    } finally {
      setLoading(false);
    }
  };

  // Build normalized rows per student -> year -> fee heads
  const statementRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return students
      .filter((s) => {
        if (!q) return true;
        return (
          String(s.student_name || '').toLowerCase().includes(q) ||
          String(s.admission_number || '').toLowerCase().includes(q) ||
          String(s.pin_no || '').toLowerCase().includes(q)
        );
      })
      .map((s) => {
        const rawItems = Array.isArray(s.rawGroupedData) ? s.rawGroupedData : [];
        const yearMap = new Map();

        rawItems.forEach((item) => {
          const yr = Number(item.studentYear || 1);
          if (year !== 'ALL' && yr !== Number(year)) return;

          const original = Number(item.totalAmount || 0);
          const concession = Number(item.concessionAmount || 0);
          const toBeCollected = Math.max(0, original - concession);
          const paid = Number(item.paidAmount || 0);
          const balance = Math.max(0, toBeCollected - paid);

          if (!yearMap.has(yr)) {
            yearMap.set(yr, []);
          }
          yearMap.get(yr).push({
            feeHeadName: item.feeHeadName || 'Fee',
            feeHeadCode: item.feeHeadCode || '',
            original,
            concession,
            toBeCollected,
            paid,
            balance,
          });
        });

        const years = Array.from(yearMap.entries())
          .sort(([a], [b]) => a - b)
          .map(([yr, heads]) => {
            const sortedHeads = [...heads].sort((a, b) =>
              a.feeHeadName.localeCompare(b.feeHeadName)
            );
            const subtotal = sortedHeads.reduce(
              (acc, h) => ({
                original: acc.original + h.original,
                concession: acc.concession + h.concession,
                toBeCollected: acc.toBeCollected + h.toBeCollected,
                paid: acc.paid + h.paid,
                balance: acc.balance + h.balance,
              }),
              { original: 0, concession: 0, toBeCollected: 0, paid: 0, balance: 0 }
            );
            return { year: yr, heads: sortedHeads, subtotal };
          });

        const studentTotal = years.reduce(
          (acc, y) => ({
            original: acc.original + y.subtotal.original,
            concession: acc.concession + y.subtotal.concession,
            toBeCollected: acc.toBeCollected + y.subtotal.toBeCollected,
            paid: acc.paid + y.subtotal.paid,
            balance: acc.balance + y.subtotal.balance,
          }),
          { original: 0, concession: 0, toBeCollected: 0, paid: 0, balance: 0 }
        );

        return {
          student: s,
          years,
          studentTotal,
        };
      })
      .filter((entry) => entry.years.length > 0);
  }, [students, year, searchTerm]);

  const grandTotal = useMemo(
    () =>
      statementRows.reduce(
        (acc, entry) => ({
          original: acc.original + entry.studentTotal.original,
          concession: acc.concession + entry.studentTotal.concession,
          toBeCollected: acc.toBeCollected + entry.studentTotal.toBeCollected,
          paid: acc.paid + entry.studentTotal.paid,
          balance: acc.balance + entry.studentTotal.balance,
        }),
        { original: 0, concession: 0, toBeCollected: 0, paid: 0, balance: 0 }
      ),
    [statementRows]
  );

  const exportExcel = () => {
    if (statementRows.length === 0) return;

    const headers = [
      '#',
      'PIN / Adm No',
      'Student Name',
      'Course / Branch',
      'Batch',
      'Quota',
      'Year',
      'Fee Head',
      'Original Fee',
      'Concession',
      'To Be Collected',
      'Paid',
      'Balance',
    ];
    const colCount = headers.length;
    const filterSummary = [
      `College: ${college || 'All'}`,
      `Course: ${course || 'All'}`,
      `Branch: ${branch || 'All'}`,
      `Batch: ${batch || 'All'}`,
      `Quota: ${quota || 'All'}`,
      `Year: ${year === 'ALL' ? 'All Years' : `Year ${year}`}`,
    ].join('   |   ');

    const aoa = [
      ['STUDENT FEE STATEMENT', ...Array(colCount - 1).fill('')],
      [filterSummary, ...Array(colCount - 1).fill('')],
      Array(colCount).fill(''),
      headers,
    ];

    const merges = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: colCount - 1 } },
    ];
    const studentTotalRowIndices = [];
    const spacerRowIndices = new Set();
    const headerRowIdx = 3;

    statementRows.forEach(({ student, years, studentTotal }, sIdx) => {
      const studentStartRow = aoa.length;
      const totalStudentHeadRows = years.reduce((sum, y) => sum + y.heads.length, 0);
      const pinOrAdm = student.pin_no || student.admission_number || '';
      const courseBranch = [student.course, student.branch].filter(Boolean).join(' - ');
      const studQuota = student.stud_type || student.student_type || student.quota || '';

      years.forEach((yrGroup) => {
        const yearStartRow = aoa.length;
        yrGroup.heads.forEach((h) => {
          aoa.push([
            sIdx + 1,
            pinOrAdm,
            student.student_name || '',
            courseBranch,
            student.batch || '',
            studQuota,
            `Year ${yrGroup.year}`,
            h.feeHeadName,
            h.original,
            h.concession,
            h.toBeCollected,
            h.paid,
            h.balance,
          ]);
        });
        if (yrGroup.heads.length > 1) {
          merges.push({
            s: { r: yearStartRow, c: 6 },
            e: { r: yearStartRow + yrGroup.heads.length - 1, c: 6 },
          });
        }
      });

      if (totalStudentHeadRows > 1) {
        [0, 1, 2, 3, 4, 5].forEach((c) => {
          merges.push({
            s: { r: studentStartRow, c },
            e: { r: studentStartRow + totalStudentHeadRows - 1, c },
          });
        });
      }

      const subRowIdx = aoa.length;
      studentTotalRowIndices.push(subRowIdx);
      aoa.push([
        `Student Total (${pinOrAdm})`,
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        studentTotal.original,
        studentTotal.concession,
        studentTotal.toBeCollected,
        studentTotal.paid,
        studentTotal.balance,
      ]);
      merges.push({ s: { r: subRowIdx, c: 0 }, e: { r: subRowIdx, c: 7 } });

      if (sIdx < statementRows.length - 1) {
        spacerRowIndices.add(aoa.length);
        aoa.push(Array(colCount).fill(''));
      }
    });

    const grandRowIdx = aoa.length;
    aoa.push([
      `Grand Total (${statementRows.length} Students)`,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      grandTotal.original,
      grandTotal.concession,
      grandTotal.toBeCollected,
      grandTotal.paid,
      grandTotal.balance,
    ]);
    merges.push({ s: { r: grandRowIdx, c: 0 }, e: { r: grandRowIdx, c: 7 } });

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!merges'] = merges;
    ws['!views'] = [
      {
        state: 'frozen',
        ySplit: headerRowIdx + 1,
        topLeftCell: `A${headerRowIdx + 2}`,
        activePane: 'bottomLeft',
      },
    ];
    ws['!cols'] = [
      { wch: 6 },
      { wch: 15 },
      { wch: 28 },
      { wch: 20 },
      { wch: 10 },
      { wch: 14 },
      { wch: 10 },
      { wch: 28 },
      { wch: 15 },
      { wch: 14 },
      { wch: 16 },
      { wch: 14 },
      { wch: 14 },
    ];
    ws['!rows'] = [{ hpt: 28 }, { hpt: 20 }, { hpt: 8 }, { hpt: 24 }];

    const thinBorder = {
      top: { style: 'thin', color: { rgb: 'CBD5E1' } },
      bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
      left: { style: 'thin', color: { rgb: 'CBD5E1' } },
      right: { style: 'thin', color: { rgb: 'CBD5E1' } },
    };

    for (let r = 0; r < aoa.length; r++) {
      for (let c = 0; c < colCount; c++) {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (!ws[ref]) ws[ref] = { t: 's', v: '' };

        if (r === 0) {
          ws[ref].s = {
            font: { bold: true, sz: 13, color: { rgb: 'FFFFFF' } },
            fill: { fgColor: { rgb: '1E3A8A' } },
            alignment: { horizontal: 'center', vertical: 'center' },
          };
        } else if (r === 1) {
          ws[ref].s = {
            font: { bold: true, sz: 9, color: { rgb: '334155' } },
            fill: { fgColor: { rgb: 'EFF6FF' } },
            alignment: { horizontal: 'center', vertical: 'center' },
          };
        } else if (r === headerRowIdx) {
          ws[ref].s = {
            font: { bold: true, sz: 10, color: { rgb: '0F172A' } },
            fill: { fgColor: { rgb: 'E2E8F0' } },
            alignment: { horizontal: c >= 8 ? 'right' : c === 0 || c === 4 || c === 5 || c === 6 ? 'center' : 'left', vertical: 'center' },
            border: thinBorder,
          };
        } else if (r === grandRowIdx) {
          ws[ref].s = {
            font: { bold: true, sz: 10, color: { rgb: '0F172A' } },
            fill: { fgColor: { rgb: 'DBEAFE' } },
            alignment: { horizontal: 'right', vertical: 'center' },
            border: {
              top: { style: 'medium', color: { rgb: '1E3A8A' } },
              bottom: { style: 'medium', color: { rgb: '1E3A8A' } },
              left: thinBorder.left,
              right: thinBorder.right,
            },
            ...(c >= 8 ? { numFmt: '₹#,##0.##' } : {}),
          };
        } else if (studentTotalRowIndices.includes(r)) {
          ws[ref].s = {
            font: { bold: true, sz: 9.5, color: { rgb: '1E293B' } },
            fill: { fgColor: { rgb: 'F8FAFC' } },
            alignment: { horizontal: 'right', vertical: 'center' },
            border: thinBorder,
            ...(c >= 8 ? { numFmt: '₹#,##0.##' } : {}),
          };
        } else if (spacerRowIndices.has(r)) {
          ws[ref].s = {};
        } else if (r > headerRowIdx) {
          const isNumeric = c >= 8;
          ws[ref].s = {
            font: {
              sz: 9.5,
              bold: c === 2 || c === 6 || c === 12,
              color: {
                rgb:
                  c === 6
                    ? '1D4ED8'
                    : c === 9
                      ? '7E22CE'
                      : c === 11
                        ? '047857'
                        : c === 12 && Number(aoa[r][c]) > 0
                          ? 'DC2626'
                          : '0F172A',
              },
            },
            alignment: {
              horizontal: isNumeric ? 'right' : c === 0 || c === 4 || c === 5 || c === 6 ? 'center' : 'left',
              vertical: c <= 6 ? 'top' : 'center',
              wrapText: c === 2 || c === 3 || c === 7,
            },
            border: thinBorder,
            ...(isNumeric ? { numFmt: '₹#,##0.##' } : {}),
          };
        }
      }
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Student Fee Statement');

    const rawBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const cfb = XLSX.CFB.read(new Uint8Array(rawBuf), { type: 'array' });
    const sheetEntry = XLSX.CFB.find(cfb, '/xl/worksheets/sheet1.xml');
    if (sheetEntry && sheetEntry.content) {
      const freezeRows = headerRowIdx + 1;
      const topLeftCell = `A${freezeRows + 1}`;
      const xml = new TextDecoder().decode(sheetEntry.content).replace(
        '<sheetView workbookViewId="0"/>',
        `<sheetView workbookViewId="0"><pane ySplit="${freezeRows}" topLeftCell="${topLeftCell}" activePane="bottomLeft" state="frozen"/></sheetView>`
      );
      const encoded = new TextEncoder().encode(xml);
      sheetEntry.content = encoded;
      sheetEntry.size = encoded.length;
    }
    const outBuf = XLSX.CFB.write(cfb, { fileType: 'zip', type: 'array' });
    const blob = new Blob([new Uint8Array(outBuf)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Student_Fee_Statement_${batch || 'All'}.xlsx`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex h-screen font-sans overflow-hidden bg-gray-50">
      <Sidebar isOpenMobile={sidebarOpen} onCloseMobile={() => setSidebarOpen(false)} />

      <div className="flex-1 flex flex-col h-full overflow-hidden min-w-0">
        <header className="bg-white border-b border-gray-200 px-4 sm:px-6 py-4 flex items-center justify-between shrink-0 z-20">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50"
            >
              ☰
            </button>
            <div className="p-2 rounded-xl bg-blue-50 text-blue-600">
              <FileText size={20} />
            </div>
            <div>
              <h1 className="text-lg font-bold text-gray-900">Student Fee Statement</h1>
              <p className="text-xs text-gray-500">
                Year-wise &amp; fee-head breakdown: Original Fee, Concession, To Be Collected, Paid, and Balance
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={exportExcel}
            disabled={statementRows.length === 0}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-emerald-300 bg-emerald-50 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Download size={14} />
            Export Excel
          </button>
        </header>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* Filters */}
          <form
            onSubmit={fetchStatement}
            className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end"
          >
            <div>
              <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">College</label>
              <select
                value={college}
                onChange={(e) => handleCollegeChange(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2 text-xs bg-white outline-none focus:border-blue-500"
              >
                <option value="">All Colleges</option>
                {colleges.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Course</label>
              <select
                value={course}
                onChange={(e) => handleCourseChange(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2 text-xs bg-white outline-none focus:border-blue-500"
              >
                <option value="">All Courses</option>
                {courseOptions.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Branch</label>
              <select
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2 text-xs bg-white outline-none focus:border-blue-500"
              >
                <option value="">All Branches</option>
                {branchOptions.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Batch</label>
              <select
                value={batch}
                onChange={(e) => setBatch(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2 text-xs bg-white outline-none focus:border-blue-500"
              >
                <option value="">All Batches</option>
                {batches.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Quota</label>
              <select
                value={quota}
                onChange={(e) => setQuota(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2 text-xs bg-white outline-none focus:border-blue-500"
              >
                <option value="">All Quotas</option>
                {quotas.map((q) => (
                  <option key={q} value={q}>{q}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Year</label>
              <select
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-2.5 py-2 text-xs bg-white outline-none focus:border-blue-500"
              >
                <option value="ALL">All Years</option>
                {yearOptions.map((y) => (
                  <option key={y} value={y}>Year {y}</option>
                ))}
              </select>
            </div>

            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="PIN / Name"
                  className="w-full border border-gray-300 rounded-lg pl-7 pr-2.5 py-2 text-xs bg-white outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {loading && <Loader2 size={13} className="animate-spin" />}
                Load
              </button>
            </div>
          </form>

          {/* Grand Summary Cards */}
          {hasLoaded && !loading && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="bg-white rounded-xl border border-gray-200 p-3.5 shadow-sm">
                <div className="text-[10px] font-bold text-gray-400 uppercase">Original Fee</div>
                <div className="text-lg font-extrabold text-gray-900 font-mono mt-0.5">₹{fmtMoney(grandTotal.original)}</div>
              </div>
              <div className="bg-white rounded-xl border border-gray-200 p-3.5 shadow-sm">
                <div className="text-[10px] font-bold text-gray-400 uppercase">Concession</div>
                <div className="text-lg font-extrabold text-purple-600 font-mono mt-0.5">₹{fmtMoney(grandTotal.concession)}</div>
              </div>
              <div className="bg-white rounded-xl border border-gray-200 p-3.5 shadow-sm">
                <div className="text-[10px] font-bold text-gray-400 uppercase">To Be Collected</div>
                <div className="text-lg font-extrabold text-blue-700 font-mono mt-0.5">₹{fmtMoney(grandTotal.toBeCollected)}</div>
              </div>
              <div className="bg-white rounded-xl border border-gray-200 p-3.5 shadow-sm">
                <div className="text-[10px] font-bold text-gray-400 uppercase">Paid</div>
                <div className="text-lg font-extrabold text-emerald-600 font-mono mt-0.5">₹{fmtMoney(grandTotal.paid)}</div>
              </div>
              <div className="bg-white rounded-xl border border-gray-200 p-3.5 shadow-sm">
                <div className="text-[10px] font-bold text-gray-400 uppercase">Balance</div>
                <div className="text-lg font-extrabold text-red-600 font-mono mt-0.5">₹{fmtMoney(grandTotal.balance)}</div>
              </div>
            </div>
          )}

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-xs font-medium">
              {error}
            </div>
          )}

          {/* Statement Table */}
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-gray-100 border-b border-gray-200 text-[10px] font-bold text-gray-600 uppercase tracking-wider">
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">Student</th>
                    <th className="py-2.5 px-3">Year</th>
                    <th className="py-2.5 px-3">Fee Head</th>
                    <th className="py-2.5 px-3 text-right">Original Fee</th>
                    <th className="py-2.5 px-3 text-right">Concession</th>
                    <th className="py-2.5 px-3 text-right">To Be Collected</th>
                    <th className="py-2.5 px-3 text-right">Paid</th>
                    <th className="py-2.5 px-3 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {!hasLoaded ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-gray-400">
                        Select filters and click <strong>Load</strong> to view the Student Fee Statement.
                      </td>
                    </tr>
                  ) : loading ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-gray-500">
                        Loading student fee statement...
                      </td>
                    </tr>
                  ) : statementRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-gray-400">
                        No matching student fee records found.
                      </td>
                    </tr>
                  ) : (
                    statementRows.map(({ student, years, studentTotal }, sIdx) => {
                      const totalStudentRows = years.reduce((sum, y) => sum + y.heads.length, 0);
                      let renderedStudentCell = false;

                      return (
                        <React.Fragment key={student.admission_number || sIdx}>
                          {years.map((yrGroup) =>
                            yrGroup.heads.map((head, hIdx) => {
                              const showStudentCell = !renderedStudentCell;
                              if (showStudentCell) renderedStudentCell = true;
                              const showYearCell = hIdx === 0;

                              return (
                                <tr
                                  key={`${student.admission_number}-${yrGroup.year}-${hIdx}`}
                                  className="hover:bg-blue-50/30 transition-colors"
                                >
                                  {showStudentCell && (
                                    <>
                                      <td
                                        rowSpan={totalStudentRows}
                                        className="py-2.5 px-3 align-top font-mono text-gray-400 border-r border-gray-100"
                                      >
                                        {sIdx + 1}
                                      </td>
                                      <td
                                        rowSpan={totalStudentRows}
                                        className="py-2.5 px-3 align-top border-r border-gray-100 min-w-[200px]"
                                      >
                                        <div className="font-bold text-gray-900">{student.student_name}</div>
                                        <div className="text-[10px] font-mono text-gray-500 mt-0.5">
                                          {student.pin_no || student.admission_number}
                                        </div>
                                        <div className="text-[10px] text-gray-400 mt-0.5">
                                          {[student.course, student.branch, student.batch, student.stud_type || student.student_type || student.quota].filter(Boolean).join(' • ')}
                                        </div>
                                      </td>
                                    </>
                                  )}

                                  {showYearCell && (
                                    <td
                                      rowSpan={yrGroup.heads.length}
                                      className="py-2.5 px-3 align-top font-bold text-blue-700 bg-blue-50/30 border-r border-gray-100 whitespace-nowrap"
                                    >
                                      Year {yrGroup.year}
                                    </td>
                                  )}

                                  <td className="py-2 px-3 font-medium text-gray-800">{head.feeHeadName}</td>
                                  <td className="py-2 px-3 text-right font-mono text-gray-700">₹{fmtMoney(head.original)}</td>
                                  <td className="py-2 px-3 text-right font-mono text-purple-600">
                                    {head.concession > 0 ? `₹${fmtMoney(head.concession)}` : '-'}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono font-semibold text-blue-700">
                                    ₹{fmtMoney(head.toBeCollected)}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono font-semibold text-emerald-600">
                                    ₹{fmtMoney(head.paid)}
                                  </td>
                                  <td className={`py-2 px-3 text-right font-mono font-bold ${head.balance > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                                    ₹{fmtMoney(head.balance)}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                          <tr className="bg-gray-50 border-b-2 border-gray-200 font-bold text-gray-800">
                            <td colSpan={4} className="py-2 px-3 text-right text-[11px] uppercase tracking-wide text-gray-500">
                              Student Total ({student.pin_no || student.admission_number})
                            </td>
                            <td className="py-2 px-3 text-right font-mono">₹{fmtMoney(studentTotal.original)}</td>
                            <td className="py-2 px-3 text-right font-mono text-purple-700">₹{fmtMoney(studentTotal.concession)}</td>
                            <td className="py-2 px-3 text-right font-mono text-blue-800">₹{fmtMoney(studentTotal.toBeCollected)}</td>
                            <td className="py-2 px-3 text-right font-mono text-emerald-700">₹{fmtMoney(studentTotal.paid)}</td>
                            <td className="py-2 px-3 text-right font-mono text-red-700">₹{fmtMoney(studentTotal.balance)}</td>
                          </tr>
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
                {statementRows.length > 0 && (
                  <tfoot>
                    <tr className="bg-gray-100 border-t-2 border-gray-300 font-extrabold text-gray-900">
                      <td colSpan={4} className="py-3 px-3 text-right uppercase text-[11px]">
                        Grand Total ({statementRows.length} students)
                      </td>
                      <td className="py-3 px-3 text-right font-mono">₹{fmtMoney(grandTotal.original)}</td>
                      <td className="py-3 px-3 text-right font-mono text-purple-700">₹{fmtMoney(grandTotal.concession)}</td>
                      <td className="py-3 px-3 text-right font-mono text-blue-800">₹{fmtMoney(grandTotal.toBeCollected)}</td>
                      <td className="py-3 px-3 text-right font-mono text-emerald-700">₹{fmtMoney(grandTotal.paid)}</td>
                      <td className="py-3 px-3 text-right font-mono text-red-700">₹{fmtMoney(grandTotal.balance)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
};

export default StudentFeeStatement;
