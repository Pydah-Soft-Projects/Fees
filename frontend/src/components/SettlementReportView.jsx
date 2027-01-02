import React, { useMemo, useState } from 'react';
import XLSX from 'xlsx-js-style';
import {
    Landmark,
    CreditCard,
    TrendingUp,
    RotateCcw,
    CheckCircle2,
    AlertTriangle,
    Search,
    FileSpreadsheet,
    ChevronDown,
    ChevronUp,
    Building2,
} from 'lucide-react';

const formatCurrency = (val) =>
    `₹${Number(val || 0).toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    })}`;

const formatDateTime = (raw) => {
    if (!raw) return '-';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return String(raw);
    return d.toLocaleString('en-IN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
};

const formatDateOnly = (raw) => {
    if (!raw) return '-';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return String(raw);
    return d.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
    });
};

const RECON_BADGES = {
    MATCHED: {
        label: 'Matched in Fees',
        className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    },
    AMOUNT_MISMATCH: {
        label: 'Amount Mismatch',
        className: 'bg-amber-50 text-amber-700 border-amber-200',
    },
    CANCELLED_IN_FEES: {
        label: 'Cancelled in Fees',
        className: 'bg-rose-50 text-rose-700 border-rose-200',
    },
    NOT_RECORDED_IN_FEES: {
        label: 'Not in Fees',
        className: 'bg-red-50 text-red-700 border-red-200',
    },
};

const SettlementReportView = ({ data, loading, error, startDate, endDate }) => {
    const [searchQuery, setSearchQuery] = useState('');
    const [providerFilter, setProviderFilter] = useState('ALL');
    const [hideZeroAccounts, setHideZeroAccounts] = useState(false);
    const [expandedIds, setExpandedIds] = useState([]);

    const accounts = useMemo(() => data?.accounts || [], [data]);

    const filteredAccounts = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return accounts.filter((acc) => {
            if (providerFilter !== 'ALL' && acc.provider !== providerFilter) return false;
            if (hideZeroAccounts && acc.transactionCount === 0) return false;
            if (!q) return true;
            return (
                String(acc.accountName || '').toLowerCase().includes(q) ||
                String(acc.subMerchantId || '').toLowerCase().includes(q) ||
                String(acc.accountNumber || '').toLowerCase().includes(q) ||
                String(acc.keyId || '').toLowerCase().includes(q) ||
                String(acc.provider || '').toLowerCase().includes(q)
            );
        });
    }, [accounts, searchQuery, providerFilter, hideZeroAccounts]);

    const filteredTotals = useMemo(() => {
        return filteredAccounts.reduce(
            (acc, item) => {
                acc.transactionCount += item.transactionCount || 0;
                acc.grossAmountRupees += item.grossAmountRupees || 0;
                acc.refundedAmountRupees += item.refundedAmountRupees || 0;
                acc.netSettlementAmountRupees += item.netSettlementAmountRupees || 0;
                acc.feesRecordedTotal += item.feesRecordedTotal || 0;
                acc.unrecordedCount += item.unrecordedCount || 0;
                return acc;
            },
            {
                accountCount: filteredAccounts.length,
                transactionCount: 0,
                grossAmountRupees: 0,
                refundedAmountRupees: 0,
                netSettlementAmountRupees: 0,
                feesRecordedTotal: 0,
                unrecordedCount: 0,
            }
        );
    }, [filteredAccounts]);

    const toggleExpand = (id) => {
        setExpandedIds((prev) =>
            prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
        );
    };

    const handleExportExcel = () => {
        const wb = XLSX.utils.book_new();

        const summaryRows = [
            ['PPG SETTLEMENT REPORT (ACCOUNT & SUB-MERCHANT WISE)'],
            [`DATE RANGE: ${startDate} to ${endDate}`],
            [],
            [
                'S.NO',
                'ACCOUNT NAME',
                'BANK ACCOUNT NO',
                'SUB-MERCHANT ID',
                'PROVIDER',
                'TXN COUNT',
                'GROSS AMOUNT (INR)',
                'REFUNDED (INR)',
                'NET SETTLEMENT (INR)',
            ],
        ];

        filteredAccounts.forEach((acc, idx) => {
            summaryRows.push([
                idx + 1,
                acc.accountName || '',
                acc.accountNumber || '-',
                acc.subMerchantId || '-',
                acc.provider || '',
                acc.transactionCount || 0,
                acc.grossAmountRupees || 0,
                acc.refundedAmountRupees || 0,
                acc.netSettlementAmountRupees || 0,
            ]);
        });

        summaryRows.push([]);
        summaryRows.push([
            '',
            'GRAND TOTAL',
            '',
            '',
            '',
            filteredTotals.transactionCount,
            Number(filteredTotals.grossAmountRupees.toFixed(2)),
            Number(filteredTotals.refundedAmountRupees.toFixed(2)),
            Number(filteredTotals.netSettlementAmountRupees.toFixed(2)),
        ]);

        const styleTitleAndTable = (sheet, colCount, headerRowIdx, totalRowIdx) => {
            try {
                if (sheet['A1']) {
                    sheet['A1'].s = {
                        font: { bold: true, sz: 14 },
                        alignment: { horizontal: 'center', vertical: 'center' },
                    };
                }
                if (sheet['A2']) {
                    sheet['A2'].s = {
                        font: { bold: true, sz: 10 },
                        alignment: { horizontal: 'center', vertical: 'center' },
                    };
                }
                for (let c = 0; c < colCount; c++) {
                    const hAddr = XLSX.utils.encode_cell({ r: headerRowIdx, c });
                    if (sheet[hAddr]) {
                        sheet[hAddr].s = {
                            font: { bold: true, sz: 10 },
                            fill: { fgColor: { rgb: 'F2F2F2' } },
                            border: {
                                top: { style: 'thin', color: { rgb: 'D1D5DB' } },
                                bottom: { style: 'thin', color: { rgb: 'D1D5DB' } },
                            },
                        };
                    }
                    if (totalRowIdx !== null && totalRowIdx !== undefined) {
                        const tAddr = XLSX.utils.encode_cell({ r: totalRowIdx, c });
                        if (sheet[tAddr]) {
                            sheet[tAddr].s = {
                                font: { bold: true, sz: 11 },
                                fill: { fgColor: { rgb: 'F2F2F2' } },
                                border: {
                                    top: { style: 'thin', color: { rgb: '9CA3AF' } },
                                    bottom: { style: 'double', color: { rgb: '9CA3AF' } },
                                },
                            };
                        }
                    }
                }
            } catch (e) {
                console.error('Error styling settlement sheet:', e);
            }
        };

        const summaryTotalRowIdx = summaryRows.length - 1;
        summaryRows.push([]);
        summaryRows.push(['Note: Amounts shown above are settled to the respective bank accounts on the next working day (T+1).']);
        const summaryNoteRowIdx = summaryRows.length - 1;

        const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
        summarySheet['!merges'] = [
            { s: { r: 0, c: 0 }, e: { r: 0, c: 8 } },
            { s: { r: 1, c: 0 }, e: { r: 1, c: 8 } },
            { s: { r: summaryNoteRowIdx, c: 0 }, e: { r: summaryNoteRowIdx, c: 8 } },
        ];
        const maxAccountNameLen = filteredAccounts.reduce(
            (max, acc) => Math.max(max, String(acc.accountName || '').length),
            24
        );
        summarySheet['!cols'] = [
            { wch: 7 },
            { wch: maxAccountNameLen + 4 },
            { wch: 20 },
            { wch: 22 },
            { wch: 12 },
            { wch: 11 },
            { wch: 18 },
            { wch: 16 },
            { wch: 20 },
        ];
        styleTitleAndTable(summarySheet, 9, 3, summaryTotalRowIdx);
        if (summarySheet[`A${summaryNoteRowIdx + 1}`]) {
            summarySheet[`A${summaryNoteRowIdx + 1}`].s = {
                font: { italic: true, sz: 10, color: { rgb: '4B5563' } },
            };
        }
        XLSX.utils.book_append_sheet(wb, summarySheet, 'Settlement Summary');

        const detailRows = [
            ['PPG SETTLEMENT TRANSACTION DETAILS'],
            [`DATE RANGE: ${startDate} to ${endDate}`],
            [],
            [
                'SUB-MERCHANT ID',
                'PPG PAYMENT ID',
                'PROVIDER PAYMENT ID',
                'PAID AT',
                'RECEIPT NO(S)',
                'STUDENT ID',
                'PIN NO',
                'STUDENT NAME',
                'COLLEGE',
                'COURSE',
                'FEE HEAD(S)',
                'NET SETTLEMENT (INR)',
            ],
        ];

        filteredAccounts.forEach((acc) => {
            (acc.transactions || []).forEach((tx) => {
                detailRows.push([
                    acc.subMerchantId || '-',
                    tx.paymentId || '',
                    tx.providerPaymentId || tx.providerOrderId || '',
                    formatDateOnly(tx.paidAt),
                    (tx.feesReceipts || []).join(', ') || '-',
                    tx.feesStudentId || '',
                    tx.feesPinNo || '-',
                    tx.feesStudentName || '',
                    tx.college?.code || tx.college?.name || '',
                    tx.course?.code || tx.course?.name || '',
                    (tx.feesFeeHeads || []).join(', ') || '-',
                    tx.netAmountRupees || 0,
                ]);
            });
        });

        detailRows.push([]);
        detailRows.push([
            '',
            'GRAND TOTAL',
            `Txns: ${filteredTotals.transactionCount}`,
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            Number(filteredTotals.netSettlementAmountRupees.toFixed(2)),
        ]);

        const detailTotalRowIdx = detailRows.length - 1;
        const detailSheet = XLSX.utils.aoa_to_sheet(detailRows);
        detailSheet['!merges'] = [
            { s: { r: 0, c: 0 }, e: { r: 0, c: 11 } },
            { s: { r: 1, c: 0 }, e: { r: 1, c: 11 } },
        ];
        detailSheet['!cols'] = [
            { wch: 20 },
            { wch: 24 },
            { wch: 24 },
            { wch: 20 },
            { wch: 18 },
            { wch: 16 },
            { wch: 16 },
            { wch: 24 },
            { wch: 12 },
            { wch: 12 },
            { wch: 24 },
            { wch: 20 },
        ];
        styleTitleAndTable(detailSheet, 12, 3, detailTotalRowIdx);
        XLSX.utils.book_append_sheet(wb, detailSheet, 'Transactions');

        XLSX.writeFile(wb, `PPG_Settlement_Report_${startDate}_to_${endDate}.xlsx`);
    };

    return (
        <div className="space-y-6">
            {/* Summary Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="rounded-xl border border-blue-100 bg-gradient-to-br from-blue-50 to-blue-100/30 p-4">
                    <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-blue-700">
                            Net Settlement
                        </span>
                        <span className="p-2 rounded-lg bg-blue-100 text-blue-600">
                            <TrendingUp size={16} />
                        </span>
                    </div>
                    <p className="text-xl font-extrabold text-blue-950 mt-2">
                        {formatCurrency(filteredTotals.netSettlementAmountRupees)}
                    </p>
                    <p className="text-[10px] text-blue-600 mt-1">
                        Across {filteredTotals.accountCount} account(s)
                    </p>
                </div>

                <div className="rounded-xl border border-emerald-100 bg-gradient-to-br from-emerald-50 to-emerald-100/30 p-4">
                    <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                            Gross Gateway
                        </span>
                        <span className="p-2 rounded-lg bg-emerald-100 text-emerald-600">
                            <CreditCard size={16} />
                        </span>
                    </div>
                    <p className="text-xl font-extrabold text-emerald-950 mt-2">
                        {formatCurrency(filteredTotals.grossAmountRupees)}
                    </p>
                    <p className="text-[10px] text-emerald-700 mt-1">
                        {filteredTotals.transactionCount} succeeded txns
                    </p>
                </div>

                <div className="rounded-xl border border-amber-100 bg-gradient-to-br from-amber-50 to-amber-100/30 p-4">
                    <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                            Refunded
                        </span>
                        <span className="p-2 rounded-lg bg-amber-100 text-amber-600">
                            <RotateCcw size={16} />
                        </span>
                    </div>
                    <p className="text-xl font-extrabold text-amber-950 mt-2">
                        {formatCurrency(filteredTotals.refundedAmountRupees)}
                    </p>
                    <p className="text-[10px] text-amber-700 mt-1">Deducted from gross</p>
                </div>

                <div className="rounded-xl border border-indigo-100 bg-gradient-to-br from-indigo-50 to-indigo-100/30 p-4">
                    <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-700">
                            Recorded in Fees
                        </span>
                        <span className="p-2 rounded-lg bg-indigo-100 text-indigo-600">
                            <Landmark size={16} />
                        </span>
                    </div>
                    <p className="text-xl font-extrabold text-indigo-950 mt-2">
                        {formatCurrency(filteredTotals.feesRecordedTotal)}
                    </p>
                    <p className="text-[10px] text-indigo-700 mt-1">Matched active receipts</p>
                </div>

                <div className="rounded-xl border border-rose-100 bg-gradient-to-br from-rose-50 to-rose-100/30 p-4">
                    <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-rose-700">
                            Discrepancies
                        </span>
                        <span className="p-2 rounded-lg bg-rose-100 text-rose-600">
                            <AlertTriangle size={16} />
                        </span>
                    </div>
                    <p className="text-xl font-extrabold text-rose-950 mt-2">
                        {filteredTotals.unrecordedCount}
                    </p>
                    <p className="text-[10px] text-rose-700 mt-1">
                        Missing or cancelled in Fees
                    </p>
                </div>
            </div>

            {/* Filter & Export Toolbar */}
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3 bg-gray-50/60">
                    <div className="flex flex-wrap items-center gap-3">
                        <div className="relative">
                            <Search
                                size={14}
                                className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                            />
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Search sub-merchant ID, account, key..."
                                className="pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 w-64"
                            />
                        </div>

                        <select
                            value={providerFilter}
                            onChange={(e) => setProviderFilter(e.target.value)}
                            className="px-3 py-1.5 text-xs border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium text-gray-700"
                        >
                            <option value="ALL">All Gateways</option>
                            <option value="EASEBUZZ">Easebuzz</option>
                            <option value="CASHFREE">Cashfree</option>
                            <option value="RAZORPAY">Razorpay</option>
                            <option value="MOCK">Mock</option>
                        </select>

                        <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer select-none">
                            <input
                                type="checkbox"
                                checked={hideZeroAccounts}
                                onChange={(e) => setHideZeroAccounts(e.target.checked)}
                                className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                            />
                            Hide ₹0 accounts
                        </label>
                    </div>

                    <button
                        onClick={handleExportExcel}
                        disabled={loading || filteredAccounts.length === 0}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition shadow-sm"
                    >
                        <FileSpreadsheet size={14} /> Export Excel
                    </button>
                </div>

                {error && (
                    <div className="p-4 m-4 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                        {error}
                    </div>
                )}

                <div className="overflow-x-auto min-h-[320px]">
                    <table className="w-full text-left border-collapse">
                        <thead>
                            <tr className="bg-gray-50/80 border-b border-gray-100 text-[11px] uppercase tracking-wider text-gray-500 font-bold">
                                <th className="py-3.5 px-5">Account / Bank Details</th>
                                <th className="py-3.5 px-4">Sub-Merchant ID</th>
                                <th className="py-3.5 px-4">Provider / Key ID</th>
                                <th className="py-3.5 px-4 text-right">Txns</th>
                                <th className="py-3.5 px-4 text-right">Gross</th>
                                <th className="py-3.5 px-4 text-right">Refunded</th>
                                <th className="py-3.5 px-4 text-right text-blue-900">Net Settlement</th>
                                <th className="py-3.5 px-4 text-right">Fees Sync</th>
                                <th className="py-3.5 px-4 text-center">Details</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 text-xs">
                            {loading ? (
                                <tr>
                                    <td colSpan={9} className="py-12 text-center text-gray-400">
                                        Loading settlement report from PPG...
                                    </td>
                                </tr>
                            ) : filteredAccounts.length === 0 ? (
                                <tr>
                                    <td colSpan={9} className="py-12 text-center text-gray-400">
                                        No settlement accounts found for the selected filters.
                                    </td>
                                </tr>
                            ) : (
                                filteredAccounts.map((acc) => {
                                    const isExpanded = expandedIds.includes(
                                        acc.providerConfigurationId
                                    );
                                    return (
                                        <React.Fragment key={acc.providerConfigurationId}>
                                            <tr
                                                onClick={() =>
                                                    acc.transactionCount > 0 &&
                                                    toggleExpand(acc.providerConfigurationId)
                                                }
                                                className={`hover:bg-blue-50/40 transition-colors ${
                                                    acc.transactionCount > 0 ? 'cursor-pointer' : ''
                                                }`}
                                            >
                                                <td className="py-3.5 px-5">
                                                    <div className="flex items-start gap-2.5">
                                                        <div className="p-2 rounded-lg bg-blue-50 text-blue-600 mt-0.5">
                                                            <Building2 size={14} />
                                                        </div>
                                                        <div>
                                                            <div className="font-bold text-gray-900">
                                                                {acc.accountName}
                                                            </div>
                                                            <div className="text-[11px] text-gray-500 font-mono">
                                                                A/C: {acc.accountNumber || 'Not set'}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="py-3.5 px-4">
                                                    {acc.subMerchantId ? (
                                                        <span className="inline-block px-2 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 font-mono text-[11px] font-semibold">
                                                            {acc.subMerchantId}
                                                        </span>
                                                    ) : (
                                                        <span className="text-gray-400 text-[11px]">
                                                            —
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="py-3.5 px-4">
                                                    <div className="flex items-center gap-1.5">
                                                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-gray-100 text-gray-700 border border-gray-200">
                                                            {acc.provider}
                                                        </span>
                                                        <span
                                                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                                                                acc.environment === 'LIVE'
                                                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                                    : 'bg-amber-50 text-amber-700 border border-amber-200'
                                                            }`}
                                                        >
                                                            {acc.environment}
                                                        </span>
                                                    </div>
                                                    <div className="text-[10px] text-gray-500 font-mono mt-1">
                                                        {acc.keyId || '-'}
                                                    </div>
                                                </td>
                                                <td className="py-3.5 px-4 text-right font-semibold text-gray-800">
                                                    {acc.transactionCount}
                                                </td>
                                                <td className="py-3.5 px-4 text-right font-semibold text-gray-700">
                                                    {formatCurrency(acc.grossAmountRupees)}
                                                </td>
                                                <td className="py-3.5 px-4 text-right font-semibold text-amber-600">
                                                    {formatCurrency(acc.refundedAmountRupees)}
                                                </td>
                                                <td className="py-3.5 px-4 text-right font-extrabold text-blue-900">
                                                    {formatCurrency(acc.netSettlementAmountRupees)}
                                                </td>
                                                <td className="py-3.5 px-4 text-right">
                                                    {acc.transactionCount === 0 ? (
                                                        <span className="text-gray-400 text-[11px]">
                                                            No txns
                                                        </span>
                                                    ) : acc.unrecordedCount === 0 ? (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                            <CheckCircle2 size={11} /> All Matched
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                                                            <AlertTriangle size={11} />{' '}
                                                            {acc.unrecordedCount} Issue(s)
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="py-3.5 px-4 text-center">
                                                    {acc.transactionCount > 0 && (
                                                        <button
                                                            type="button"
                                                            className="p-1 rounded hover:bg-gray-100 text-gray-500"
                                                        >
                                                            {isExpanded ? (
                                                                <ChevronUp size={16} />
                                                            ) : (
                                                                <ChevronDown size={16} />
                                                            )}
                                                        </button>
                                                    )}
                                                </td>
                                            </tr>

                                            {isExpanded && acc.transactions?.length > 0 && (
                                                <tr className="bg-blue-50/30">
                                                    <td colSpan={9} className="p-4 pl-10 pr-6">
                                                        <div className="bg-white rounded-lg border border-blue-100 shadow-sm overflow-hidden">
                                                            <div className="px-4 py-2.5 bg-blue-50/60 border-b border-blue-100 flex items-center justify-between">
                                                                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-900">
                                                                    Transactions for {acc.accountName}
                                                                    {acc.subMerchantId
                                                                        ? ` (Sub-Merchant: ${acc.subMerchantId})`
                                                                        : ''}
                                                                </span>
                                                                <span className="text-[10px] font-semibold text-blue-700">
                                                                    {acc.transactions.length} payment(s)
                                                                </span>
                                                            </div>
                                                            <div className="overflow-x-auto max-h-[380px]">
                                                                <table className="w-full text-[11px] text-left">
                                                                    <thead className="bg-gray-50 text-gray-500 font-semibold sticky top-0">
                                                                        <tr>
                                                                            <th className="px-3 py-2.5">Paid At</th>
                                                                            <th className="px-3 py-2.5">Source App</th>
                                                                            <th className="px-3 py-2.5">PPG Payment ID</th>
                                                                            <th className="px-3 py-2.5">Student</th>
                                                                            <th className="px-3 py-2.5">College / Course</th>
                                                                            <th className="px-3 py-2.5">Receipt #</th>
                                                                            <th className="px-3 py-2.5">Fee Head(s)</th>
                                                                            <th className="px-3 py-2.5 text-right">PPG Net</th>
                                                                            <th className="px-3 py-2.5 text-right">Fees Recorded</th>
                                                                            <th className="px-3 py-2.5">Reconciliation</th>
                                                                        </tr>
                                                                    </thead>
                                                                    <tbody className="divide-y divide-gray-100">
                                                                        {acc.transactions.map((tx) => {
                                                                            const badge =
                                                                                RECON_BADGES[
                                                                                    tx.reconciliationStatus
                                                                                ] ||
                                                                                RECON_BADGES.NOT_RECORDED_IN_FEES;
                                                                            return (
                                                                                <tr
                                                                                    key={tx.paymentId}
                                                                                    className="hover:bg-gray-50"
                                                                                >
                                                                                    <td className="px-3 py-2 text-gray-500 whitespace-nowrap">
                                                                                        {formatDateTime(tx.paidAt)}
                                                                                    </td>
                                                                                    <td className="px-3 py-2">
                                                                                        <span className="inline-block px-2 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-semibold whitespace-nowrap">
                                                                                            {tx.applicationName || tx.applicationCode || '-'}
                                                                                        </span>
                                                                                    </td>
                                                                                    <td className="px-3 py-2 font-mono text-gray-700">
                                                                                        <div>{tx.paymentId}</div>
                                                                                        {tx.providerPaymentId && (
                                                                                            <div className="text-[10px] text-gray-400">
                                                                                                {tx.providerPaymentId}
                                                                                            </div>
                                                                                        )}
                                                                                    </td>
                                                                                    <td className="px-3 py-2">
                                                                                        <div className="font-semibold text-gray-800">
                                                                                            {tx.feesStudentName || '-'}
                                                                                        </div>
                                                                                        <div className="text-[10px] text-gray-500 font-mono">
                                                                                            {tx.feesStudentId || '-'}
                                                                                        </div>
                                                                                    </td>
                                                                                    <td className="px-3 py-2 text-gray-600">
                                                                                        {tx.college?.code || tx.college?.name || '-'}
                                                                                        {tx.course?.code ? ` / ${tx.course.code}` : ''}
                                                                                    </td>
                                                                                    <td className="px-3 py-2 font-mono text-gray-600">
                                                                                        {tx.feesReceipts?.length > 0
                                                                                            ? tx.feesReceipts.join(', ')
                                                                                            : '-'}
                                                                                    </td>
                                                                                    <td className="px-3 py-2 text-gray-600">
                                                                                        {tx.feesFeeHeads?.length > 0
                                                                                            ? tx.feesFeeHeads.join(', ')
                                                                                            : '-'}
                                                                                    </td>
                                                                                    <td className="px-3 py-2 text-right font-bold text-gray-900">
                                                                                        {formatCurrency(tx.netAmountRupees)}
                                                                                    </td>
                                                                                    <td className="px-3 py-2 text-right font-semibold text-indigo-700">
                                                                                        {formatCurrency(tx.feesAmount)}
                                                                                    </td>
                                                                                    <td className="px-3 py-2">
                                                                                        <span
                                                                                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold border ${badge.className}`}
                                                                                        >
                                                                                            {badge.label}
                                                                                        </span>
                                                                                    </td>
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
                                })
                            )}
                        </tbody>
                        {!loading && filteredAccounts.length > 0 && (
                            <tfoot className="bg-gray-50 border-t border-gray-200 text-xs font-bold">
                                <tr>
                                    <td colSpan={3} className="py-3.5 px-5 text-gray-800 uppercase">
                                        Grand Total ({filteredTotals.accountCount} accounts)
                                    </td>
                                    <td className="py-3.5 px-4 text-right text-gray-800">
                                        {filteredTotals.transactionCount}
                                    </td>
                                    <td className="py-3.5 px-4 text-right text-gray-800">
                                        {formatCurrency(filteredTotals.grossAmountRupees)}
                                    </td>
                                    <td className="py-3.5 px-4 text-right text-amber-700">
                                        {formatCurrency(filteredTotals.refundedAmountRupees)}
                                    </td>
                                    <td className="py-3.5 px-4 text-right text-blue-900 font-extrabold text-sm">
                                        {formatCurrency(filteredTotals.netSettlementAmountRupees)}
                                    </td>
                                    <td colSpan={2} className="py-3.5 px-4 text-right text-indigo-700">
                                        Fees: {formatCurrency(filteredTotals.feesRecordedTotal)}
                                    </td>
                                </tr>
                            </tfoot>
                        )}
                    </table>
                </div>
            </div>
        </div>
    );
};

export default SettlementReportView;
