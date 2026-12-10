import React, { forwardRef } from 'react';
import { isRtfTransaction, isBankCollectionTx, isCashCollectionTx } from '../utils/reportTxHelpers';

const matchesPaymentMode = (tx, mode = 'all') => {
    if (mode === 'all' || !mode || mode === 'none') return mode !== 'none';
    if (mode === 'Cash') return isCashCollectionTx(tx);
    if (mode === 'Online') return !isCashCollectionTx(tx);
    return true;
};

const matchesFeeGroup = (tx, allowedFeeHeads) => {
    if (!allowedFeeHeads || allowedFeeHeads.length === 0) return true;
    const fhName = (tx.feeHead || '').trim().toLowerCase();
    return allowedFeeHeads.includes(fhName);
};

const filterReportTransactions = (transactions = [], options = {}) => {
    const { mode = 'all', allowedFeeHeads } = options;
    return transactions.filter((tx) => matchesPaymentMode(tx, mode) && matchesFeeGroup(tx, allowedFeeHeads));
};

const paymentVisibility = (options = {}) => {
    const { mode = 'all', includeCash, includeBank } = options;
    const showCash = includeCash !== undefined ? !!includeCash : (mode === 'all' || mode === 'Cash');
    const showBank = includeBank !== undefined ? !!includeBank : (mode === 'all' || mode === 'Online');
    return { showCash, showBank };
};

const SingleCashierReport = ({ data, dateRange, options = {}, hideGeneratedInfo = false, hideSignatures = false }) => {
    if (!data) return null;
    const { mode = 'all', showSummary = true, showDetails = true, allowedFeeHeads, selectedGroupName } = options || {};
    const { showCash, showBank } = paymentVisibility(options);

    // Determine active, cancelled, and edited transactions based on mode + fee group selection
    const rawTransactions = data.transactions || [];
    const filteredTransactions = filterReportTransactions(rawTransactions, { mode, allowedFeeHeads });

    const activeTransactions = filteredTransactions.filter(tx => tx.status !== 'cancelled');
    const cancelledTransactions = filteredTransactions.filter(tx => tx.status === 'cancelled');
    const editedTransactions = filteredTransactions.filter(tx => tx.status !== 'cancelled' && tx.updatedAt && tx.createdAt && (new Date(tx.updatedAt).getTime() - new Date(tx.createdAt).getTime() > 10000));

    const collectionDebits = activeTransactions.filter(tx => tx.transactionType === 'DEBIT' && !isRtfTransaction(tx));

    // Summary Data for display (using active transactions only; RTF excluded from collection)
    const displayData = {
        totalCount: activeTransactions.length,
        debitAmount: collectionDebits.reduce((acc, tx) => acc + (tx.amount || 0), 0),
        creditAmount: activeTransactions.filter(tx => tx.transactionType === 'CREDIT').reduce((acc, tx) => acc + (tx.amount || 0), 0),
        cashAmount: collectionDebits.filter(tx => isCashCollectionTx(tx)).reduce((acc, tx) => acc + (tx.amount || 0), 0),
        bankAmount: collectionDebits.filter(tx => isBankCollectionTx(tx)).reduce((acc, tx) => acc + (tx.amount || 0), 0),
    };

    // 1. Pivot Data for College-wise Breakdown from filtered transactions
    const collegeData = {};

    filteredTransactions.forEach(tx => {
        if (tx.transactionType === 'DEBIT' && !isRtfTransaction(tx)) {
            const fhName = tx.feeHead || 'Unknown';
            const amount = tx.amount || 0;
            const isCash = isCashCollectionTx(tx);

            const colName = tx.college || 'Unknown';
            const courseName = tx.course || 'N/A';

            if (!collegeData[colName]) {
                collegeData[colName] = { total: 0, cash: 0, bank: 0, courses: {} };
            }
            if (!collegeData[colName].courses[courseName]) {
                collegeData[colName].courses[courseName] = { total: 0, cash: 0, bank: 0, feeHeads: {} };
            }
            if (!collegeData[colName].courses[courseName].feeHeads[fhName]) {
                collegeData[colName].courses[courseName].feeHeads[fhName] = { total: 0, cash: 0, bank: 0 };
            }

            const fhEntry = collegeData[colName].courses[courseName].feeHeads[fhName];
            fhEntry.total += amount;
            if (isCash) {
                fhEntry.cash += amount;
                collegeData[colName].courses[courseName].cash += amount;
                collegeData[colName].cash += amount;
            } else if (isBankCollectionTx(tx)) {
                fhEntry.bank += amount;
                collegeData[colName].courses[courseName].bank += amount;
                collegeData[colName].bank += amount;
            }
            collegeData[colName].courses[courseName].total += amount;
            collegeData[colName].total += amount;
        }
    });

    // Sort for display
    const sortedColleges = Object.keys(collegeData).sort();

    return (
        <div className="p-8 font-sans text-black bg-white" style={{ fontFamily: 'Arial, sans-serif' }}>
            <style type="text/css" media="print">
                {`
                    @page { size: A4; margin: 10mm; }
                    body { -webkit-print-color-adjust: exact; }
                    .print-table { width: 100%; border-collapse: collapse; font-size: 10px; border: 2px solid #000; }
                    .print-table th, .print-table td { border: 1.5px solid #000; padding: 4px 8px; }
                    .print-table th { background-color: #f0f0f0; font-weight: bold; text-align: left; }
                    .print-header { text-align: center; border-bottom: 2px solid #000; padding-bottom: 10px; margin-bottom: 15px; }
                    .compact-row { line-height: 1.2; }
                `}
            </style>

            {/* Header */}
            <div className="print-header">
                <h1 style={{ fontSize: '18px', fontWeight: 'bold', margin: 0, textTransform: 'uppercase' }}>Pydah Group of Colleges</h1>
                <p style={{ margin: '4px 0', fontSize: '11px', fontWeight: 'bold' }}>
                    CASHIER COLLECTION SUMMARY REPORT {selectedGroupName ? `[${selectedGroupName.toUpperCase()}]` : ''} {mode !== 'all' && mode !== 'none' && `(${mode === 'Online' ? 'BANK / ONLINE' : mode.toUpperCase()})`}
                </p>
            </div>

            {/* Info Row */}
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px', fontSize: '11px', borderBottom: '1px solid #ccc', paddingBottom: '8px' }}>
                <div>
                    <strong>Cashier:</strong> <span style={{ textTransform: 'uppercase' }}>{typeof data._id === 'string' ? data._id : 'N/A'}</span> {data.empNo && `(${data.empNo})`}
                </div>
                <div>
                    <strong>Date Range:</strong> {dateRange.start.split('-').reverse().join('/')} - {dateRange.end.split('-').reverse().join('/')}
                </div>
                {!hideGeneratedInfo && (
                    <div style={{ color: '#4b5563' }}>
                        <strong>Generated On:</strong> {new Date().toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })}
                    </div>
                )}
            </div>

            {/* 1. Overall Summary Section (Abstract - Single Row) */}
            {showSummary && (
                <div style={{ marginBottom: '20px' }}>
                    <h3 style={{ fontSize: '11px', fontWeight: 'bold', marginBottom: '8px', textTransform: 'uppercase', borderLeft: '4px solid #000', paddingLeft: '8px' }}>
                        Transaction Summary {mode !== 'all' && `[${mode}]`}
                    </h3>
                    <table className="print-table">
                        <thead>
                            <tr>
                                <th style={{ textAlign: 'center', width: '20%' }}>Total Receipts</th>
                                {showCash && <th style={{ textAlign: 'right', width: '20%' }}>Cash</th>}
                                {showBank && <th style={{ textAlign: 'right', width: '20%' }}>Bank (Online)</th>}
                                <th style={{ textAlign: 'right', width: '20%' }}>Concessions</th>
                                <th style={{ textAlign: 'right', width: '20%', fontWeight: 'bold' }}>Net Total</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td style={{ textAlign: 'center' }}>{displayData.totalCount}</td>
                                {showCash && <td style={{ textAlign: 'right' }}>₹{Number(displayData.cashAmount || 0).toLocaleString('en-IN')}</td>}
                                {showBank && <td style={{ textAlign: 'right' }}>₹{Number(displayData.bankAmount || 0).toLocaleString('en-IN')}</td>}
                                <td style={{ textAlign: 'right' }}>₹{Number(displayData.creditAmount || 0).toLocaleString('en-IN')}</td>
                                <td style={{ textAlign: 'right', fontWeight: 'bold', backgroundColor: '#e0e0e0' }}>₹{Number(displayData.debitAmount || 0).toLocaleString('en-IN')}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            )}            {/* 2. College-wise Breakdown (Full Width with Cash, Bank, and Net columns) */}
            {showSummary && (
                <div style={{ marginBottom: '25px' }}>
                    {sortedColleges.length > 0 ? (
                        <div>
                            <h3 style={{ fontSize: '11px', fontWeight: 'bold', marginBottom: '8px', textTransform: 'uppercase', borderLeft: '4px solid #000', paddingLeft: '8px' }}>
                                College-wise Breakdown
                            </h3>
                            <table className="print-table">
                                <thead>
                                    <tr>
                                        <th style={{ width: '55%' }}>College / Course / Fee Head Name</th>
                                        {showCash && <th style={{ textAlign: 'right', width: '15%' }}>Cash Amount</th>}
                                        {showBank && <th style={{ textAlign: 'right', width: '15%' }}>Bank Amount</th>}
                                        <th style={{ textAlign: 'right', width: '15%', fontWeight: 'bold' }}>Collection</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {sortedColleges.map((collegeName) => {
                                        const colData = collegeData[collegeName];
                                        const rows = [];

                                        // Add College Header Row
                                        rows.push(
                                            <tr key={`col-${collegeName}`} style={{ backgroundColor: '#f0f0f0', fontWeight: 'bold' }}>
                                                <td style={{ textTransform: 'uppercase', padding: '5px 8px' }}>
                                                    {collegeName} (Total)
                                                </td>
                                                {showCash && (
                                                    <td style={{ textAlign: 'right', padding: '5px 8px' }}>
                                                        ₹{Number(colData.cash).toLocaleString('en-IN')}
                                                    </td>
                                                )}
                                                {showBank && (
                                                    <td style={{ textAlign: 'right', padding: '5px 8px' }}>
                                                        ₹{Number(colData.bank).toLocaleString('en-IN')}
                                                    </td>
                                                )}
                                                <td style={{ textAlign: 'right', padding: '5px 8px' }}>
                                                    ₹{Number(colData.total).toLocaleString('en-IN')}
                                                </td>
                                            </tr>
                                        );

                                        // Add Course Rows & Fee Heads
                                        Object.entries(colData.courses)
                                            .sort((a, b) => b[1].total - a[1].total)
                                            .forEach(([courseName, courseData]) => {
                                                // Add Course Row
                                                rows.push(
                                                    <tr key={`crs-${collegeName}-${courseName}`} style={{ fontWeight: 'bold' }}>
                                                        <td style={{ paddingLeft: '15px', paddingTop: '4px', paddingBottom: '4px' }}>
                                                            — {courseName}
                                                        </td>
                                                        {showCash && (
                                                            <td style={{ textAlign: 'right', paddingTop: '4px', paddingBottom: '4px' }}>
                                                                ₹{Number(courseData.cash).toLocaleString('en-IN')}
                                                            </td>
                                                        )}
                                                        {showBank && (
                                                            <td style={{ textAlign: 'right', paddingTop: '4px', paddingBottom: '4px' }}>
                                                                ₹{Number(courseData.bank).toLocaleString('en-IN')}
                                                            </td>
                                                        )}
                                                        <td style={{ textAlign: 'right', paddingTop: '4px', paddingBottom: '4px' }}>
                                                            ₹{Number(courseData.total).toLocaleString('en-IN')}
                                                        </td>
                                                    </tr>
                                                );

                                                // Add Fee Head Rows
                                                Object.entries(courseData.feeHeads)
                                                    .filter(([_, fhVal]) => fhVal.total > 0)
                                                    .sort((a, b) => b[1].total - a[1].total)
                                                    .forEach(([headName, fhVal]) => {
                                                        rows.push(
                                                            <tr key={`fh-${collegeName}-${courseName}-${headName}`} className="compact-row" style={{ fontWeight: 'normal' }}>
                                                                <td style={{ paddingLeft: '30px', paddingTop: '3px', paddingBottom: '3px', fontStyle: 'italic' }}>
                                                                    {headName}
                                                                </td>
                                                                {showCash && (
                                                                    <td style={{ textAlign: 'right', paddingTop: '3px', paddingBottom: '3px' }}>
                                                                        ₹{Number(fhVal.cash).toLocaleString('en-IN')}
                                                                    </td>
                                                                )}
                                                                {showBank && (
                                                                    <td style={{ textAlign: 'right', paddingTop: '3px', paddingBottom: '3px' }}>
                                                                        ₹{Number(fhVal.bank).toLocaleString('en-IN')}
                                                                    </td>
                                                                )}
                                                                <td style={{ textAlign: 'right', paddingTop: '3px', paddingBottom: '3px' }}>
                                                                    ₹{Number(fhVal.total).toLocaleString('en-IN')}
                                                                </td>
                                                            </tr>
                                                        );
                                                    });
                                            });

                                        return rows;
                                    })}
                                    <tr style={{ backgroundColor: '#e0e0e0', fontWeight: 'bold' }}>
                                        <td>GRAND TOTAL</td>
                                        {showCash && <td style={{ textAlign: 'right' }}>₹{Number(displayData.cashAmount || 0).toLocaleString('en-IN')}</td>}
                                        {showBank && <td style={{ textAlign: 'right' }}>₹{Number(displayData.bankAmount || 0).toLocaleString('en-IN')}</td>}
                                        <td style={{ textAlign: 'right' }}>₹{Number(displayData.debitAmount || 0).toLocaleString('en-IN')}</td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    ) : (
                        <div style={{ textAlign: 'center', padding: '20px', border: '2px solid #000', color: '#000', fontWeight: 'bold' }}>
                            No college-wise breakdown available.
                        </div>
                    )}
                </div>
            )}

            {/* 3. Fee Head-wise Summary — shown only when abstract is selected and detailed transactions are hidden */}
            {showSummary && showDetails === false && (() => {
                const feeHeadMap = {};
                activeTransactions.filter(tx => tx.transactionType === 'DEBIT' && !isRtfTransaction(tx)).forEach(tx => {
                    const fhName = tx.feeHead || 'Unknown';
                    if (!feeHeadMap[fhName]) {
                        feeHeadMap[fhName] = { cash: 0, bank: 0, total: 0, count: 0 };
                    }
                    const amt = tx.amount || 0;
                    feeHeadMap[fhName].total += amt;
                    feeHeadMap[fhName].count += 1;
                    if (isCashCollectionTx(tx)) feeHeadMap[fhName].cash += amt;
                    else if (isBankCollectionTx(tx)) feeHeadMap[fhName].bank += amt;
                });
                const feeHeadRows = Object.entries(feeHeadMap)
                    .sort((a, b) => b[1].total - a[1].total);
                if (feeHeadRows.length === 0) return null;
                return (
                    <div style={{ marginBottom: '25px' }}>
                        <h3 style={{ fontSize: '11px', fontWeight: 'bold', marginBottom: '8px', textTransform: 'uppercase', borderLeft: '4px solid #000', paddingLeft: '8px' }}>
                            Fee Head-wise Collection
                        </h3>
                        <table className="print-table">
                            <thead>
                                <tr>
                                    <th style={{ width: '40%' }}>Fee Head</th>
                                    <th style={{ textAlign: 'center', width: '15%' }}>Transactions</th>
                                    {showCash && <th style={{ textAlign: 'right', width: '15%' }}>Cash</th>}
                                    {showBank && <th style={{ textAlign: 'right', width: '15%' }}>Bank</th>}
                                    <th style={{ textAlign: 'right', width: '15%', fontWeight: 'bold' }}>Collection</th>
                                </tr>
                            </thead>
                            <tbody>
                                {feeHeadRows.map(([fhName, fhData], idx) => (
                                    <tr key={idx} className="compact-row">
                                        <td>{fhName}</td>
                                        <td style={{ textAlign: 'center' }}>{fhData.count}</td>
                                        {showCash && <td style={{ textAlign: 'right' }}>₹{Number(fhData.cash).toLocaleString('en-IN')}</td>}
                                        {showBank && <td style={{ textAlign: 'right' }}>₹{Number(fhData.bank).toLocaleString('en-IN')}</td>}
                                        <td style={{ textAlign: 'right', fontWeight: 'bold' }}>₹{Number(fhData.total).toLocaleString('en-IN')}</td>
                                    </tr>
                                ))}
                                <tr style={{ backgroundColor: '#e0e0e0', fontWeight: 'bold' }}>
                                    <td>TOTAL</td>
                                    <td style={{ textAlign: 'center' }}>{feeHeadRows.reduce((s, [, d]) => s + d.count, 0)}</td>
                                    {showCash && <td style={{ textAlign: 'right' }}>₹{Number(displayData.cashAmount || 0).toLocaleString('en-IN')}</td>}
                                    {showBank && <td style={{ textAlign: 'right' }}>₹{Number(displayData.bankAmount || 0).toLocaleString('en-IN')}</td>}
                                    <td style={{ textAlign: 'right' }}>₹{Number(displayData.debitAmount || 0).toLocaleString('en-IN')}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                );
            })()}

            {/* 4. Individual Transactions Table — Grouped by College -> Course -> Cash / Bank */}
            {showDetails && activeTransactions.length > 0 && (() => {
                const grouped = {};
                activeTransactions.forEach(tx => {
                    const col = tx.college || 'Unknown College';
                    const course = tx.course || 'Unknown Course';
                    if (!grouped[col]) grouped[col] = {};
                    if (!grouped[col][course]) {
                        grouped[col][course] = { cash: [], bank: [], rtf: [] };
                    }
                    if (isCashCollectionTx(tx)) {
                        grouped[col][course].cash.push(tx);
                    } else if (isRtfTransaction(tx)) {
                        grouped[col][course].rtf.push(tx);
                    } else {
                        grouped[col][course].bank.push(tx);
                    }
                });

                const sortedColleges = Object.keys(grouped).sort();

                const txTableHead = (
                    <thead>
                        <tr>
                            <th>S.No</th>
                            <th>Receipt #</th>
                            <th>Student Name</th>
                            <th>Pin No</th>
                            <th>Course/Branch</th>
                            <th>Year</th>
                            <th>Fee Head</th>
                            <th style={{ textAlign: 'right' }}>Amount</th>
                        </tr>
                    </thead>
                );

                const txRow = (tx, idx) => (
                    <tr key={idx} className="compact-row">
                        <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                        <td>{tx.receiptNo}</td>
                        <td>{tx.studentName}</td>
                        <td>{(!tx.pinNo || tx.pinNo === '-' || tx.pinNo === 'null') ? tx.studentId || '-' : tx.pinNo}</td>
                        <td>{tx.course} - {tx.branch}</td>
                        <td>{tx.studentYear}</td>
                        <td>{tx.feeHead}</td>
                        <td style={{ textAlign: 'right', fontWeight: 'bold' }}>
                            {tx.transactionType === 'CREDIT' ? '-' : ''}₹{Number(tx.amount).toLocaleString('en-IN')}
                        </td>
                    </tr>
                );

                return (
                    <div style={{ marginTop: '20px' }}>
                        {sortedColleges.map((collegeName) => {
                            const courses = grouped[collegeName];
                            const sortedCourses = Object.keys(courses).sort();

                            return (
                                <div key={collegeName} style={{ marginBottom: '20px', pageBreakInside: 'avoid' }}>
                                    {/* College Header */}
                                    <div style={{ backgroundColor: '#f0f0f0', padding: '4px 8px', fontWeight: 'bold', fontSize: '11px', textTransform: 'uppercase', marginBottom: '8px', borderLeft: '4px solid #000' }}>
                                        COLLEGE: {collegeName}
                                    </div>
                                    
                                    {sortedCourses.map((courseName) => {
                                        const { cash, bank, rtf = [] } = courses[courseName];
                                        const hasCash = showCash && cash.length > 0;
                                        const hasBank = showBank && bank.length > 0;
                                        const hasRtf = showBank && rtf.length > 0;

                                        if (!hasCash && !hasBank && !hasRtf) return null;

                                        return (
                                            <div key={courseName} style={{ paddingLeft: '12px', marginBottom: '12px' }}>
                                                {/* Course Header */}
                                                <div style={{ fontWeight: 'bold', fontSize: '10px', textTransform: 'uppercase', marginBottom: '6px', borderBottom: '1px dashed #000', paddingBottom: '2px' }}>
                                                    — Course: {courseName}
                                                </div>

                                                {/* Cash Subtable */}
                                                {hasCash && (
                                                    <div style={{ marginBottom: '8px', paddingLeft: '8px' }}>
                                                        <div style={{ fontSize: '9px', fontWeight: 'bold', color: '#000', marginBottom: '4px', textTransform: 'uppercase' }}>
                                                            * Cash Transactions ({cash.length}) — Subtotal: ₹{cash.reduce((s, t) => s + (t.amount || 0), 0).toLocaleString('en-IN')}
                                                        </div>
                                                        <table className="print-table" style={{ fontSize: '7.5px' }}>
                                                            {txTableHead}
                                                            <tbody>{cash.map(txRow)}</tbody>
                                                        </table>
                                                    </div>
                                                )}

                                                {/* Bank Subtable */}
                                                {hasBank && (
                                                    <div style={{ marginBottom: '8px', paddingLeft: '8px' }}>
                                                        <div style={{ fontSize: '9px', fontWeight: 'bold', color: '#000', marginBottom: '4px', textTransform: 'uppercase' }}>
                                                            * Bank / Online Transactions ({bank.length}) — Subtotal: ₹{bank.reduce((s, t) => s + (t.amount || 0), 0).toLocaleString('en-IN')}
                                                        </div>
                                                        <table className="print-table" style={{ fontSize: '7.5px' }}>
                                                            {txTableHead}
                                                            <tbody>{bank.map(txRow)}</tbody>
                                                        </table>
                                                    </div>
                                                )}

                                                {/* RTF / Proceeding Subtable */}
                                                {hasRtf && (
                                                    <div style={{ marginBottom: '8px', paddingLeft: '8px' }}>
                                                        <div style={{ fontSize: '9px', fontWeight: 'bold', color: '#000', marginBottom: '4px', textTransform: 'uppercase' }}>
                                                            * RTF / Proceeding Transactions ({rtf.length}) — Subtotal: ₹{rtf.reduce((s, t) => s + (t.amount || 0), 0).toLocaleString('en-IN')}
                                                        </div>
                                                        <table className="print-table" style={{ fontSize: '7.5px' }}>
                                                            <thead>
                                                                <tr>
                                                                    <th>S.No</th>
                                                                    <th>Proceeding #</th>
                                                                    <th>Receipt #</th>
                                                                    <th>Student Name</th>
                                                                    <th>Pin No</th>
                                                                    <th>Course/Branch</th>
                                                                    <th>Year</th>
                                                                    <th>Fee Head</th>
                                                                    <th>Approved By</th>
                                                                    <th style={{ textAlign: 'right' }}>Amount</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody>
                                                                {rtf.map((tx, idx) => (
                                                                    <tr key={idx} className="compact-row">
                                                                        <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                                                                        <td style={{ fontWeight: 'bold' }}>{tx.proceedingNumber || tx.referenceNo || '-'}</td>
                                                                        <td>{tx.receiptNo}</td>
                                                                        <td>{tx.studentName}</td>
                                                                        <td>{(!tx.pinNo || tx.pinNo === '-' || tx.pinNo === 'null') ? tx.studentId || '-' : tx.pinNo}</td>
                                                                        <td>{tx.course} - {tx.branch}</td>
                                                                        <td>{tx.studentYear}</td>
                                                                        <td>{tx.feeHead}</td>
                                                                        <td style={{ textTransform: 'uppercase' }}>{tx.collectedByName || tx.collectedBy}</td>
                                                                        <td style={{ textAlign: 'right', fontWeight: 'bold' }}>₹{Number(tx.amount).toLocaleString('en-IN')}</td>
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
                            );
                        })}
                    </div>
                );
            })()}

            {/* Cancelled Transactions Breakdown */}
            {cancelledTransactions.length > 0 && (
                <div style={{ marginTop: '20px', pageBreakInside: 'avoid' }}>
                    <h3 style={{ fontSize: '11px', fontWeight: 'bold', marginBottom: '8px', textTransform: 'uppercase', borderLeft: '4px solid #000', paddingLeft: '8px' }}>
                        Cancelled Transactions
                    </h3>
                    <table className="print-table" style={{ fontSize: '7.5px' }}>
                        <thead>
                            <tr>
                                <th>S.No</th>
                                <th>Receipt #</th>
                                <th>Student Name</th>
                                <th>Pin No</th>
                                <th>Course/Branch</th>
                                <th>Fee Head</th>
                                <th>Cancelled By</th>
                                <th>Cancellation Reason</th>
                                <th style={{ textAlign: 'right' }}>Amount</th>
                            </tr>
                        </thead>
                        <tbody>
                            {cancelledTransactions.map((tx, idx) => (
                                <tr key={idx} className="compact-row">
                                    <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                                    <td>{tx.receiptNo}</td>
                                    <td>{tx.studentName}</td>
                                    <td>{(!tx.pinNo || tx.pinNo === '-' || tx.pinNo === 'null') ? tx.studentId || '-' : tx.pinNo}</td>
                                    <td>{tx.course} - {tx.branch}</td>
                                    <td>{tx.feeHead}</td>
                                    <td>{tx.cancelledByName || tx.cancelledBy || 'Unknown'}</td>
                                    <td>{tx.cancellationReason || '-'}</td>
                                    <td style={{ textAlign: 'right', fontWeight: 'bold' }}>
                                        ₹{Number(tx.amount).toLocaleString('en-IN')}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {/* Temporarily hidden */}
            {false && editedTransactions.length > 0 && (
                <div style={{ marginTop: '20px', pageBreakInside: 'avoid' }}>
                    <h3 style={{ fontSize: '11px', fontWeight: 'bold', marginBottom: '8px', textTransform: 'uppercase', borderLeft: '4px solid #000', paddingLeft: '8px' }}>
                        Edited Transactions
                    </h3>
                    <table className="print-table" style={{ fontSize: '7.5px' }}>
                        <thead>
                            <tr>
                                <th>S.No</th>
                                <th>Receipt #</th>
                                <th>Student Name</th>
                                <th>Pin No</th>
                                <th>Course/Branch</th>
                                <th>Fee Head</th>
                                <th>Remarks</th>
                                <th>Last Updated</th>
                                <th style={{ textAlign: 'right' }}>Amount</th>
                            </tr>
                        </thead>
                        <tbody>
                            {editedTransactions.map((tx, idx) => (
                                <tr key={idx} className="compact-row">
                                    <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                                    <td>{tx.receiptNo}</td>
                                    <td>{tx.studentName}</td>
                                    <td>{(!tx.pinNo || tx.pinNo === '-' || tx.pinNo === 'null') ? tx.studentId || '-' : tx.pinNo}</td>
                                    <td>{tx.course} - {tx.branch}</td>
                                    <td>{tx.feeHead}</td>
                                    <td>{tx.remarks || '-'}</td>
                                    <td>{tx.updatedAt ? new Date(tx.updatedAt).toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '-'}</td>
                                    <td style={{ textAlign: 'right', fontWeight: 'bold' }}>
                                        ₹{Number(tx.amount).toLocaleString('en-IN')}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {/* Table 5: Ledger Transfers (Cashless) */}
            {data.transfers && data.transfers.length > 0 && (
                <div style={{ marginBottom: '20px', pageBreakInside: 'avoid' }}>
                    <h3 style={{ fontSize: '11px', fontWeight: 'bold', marginBottom: '8px', textTransform: 'uppercase', borderLeft: '4px solid #000', paddingLeft: '8px' }}>
                        Ledger Transfers (Cashless)
                    </h3>
                    <table className="print-table">
                        <thead>
                            <tr>
                                <th style={{ textAlign: 'center', width: '5%' }}>S.No</th>
                                <th style={{ width: '20%' }}>Student</th>
                                <th style={{ width: '15%' }}>Reg No / PIN</th>
                                <th style={{ width: '15%' }}>Receipt No</th>
                                <th style={{ width: '15%' }}>Source Fee</th>
                                <th style={{ width: '15%' }}>Destination Fee</th>
                                <th style={{ textAlign: 'right', width: '15%' }}>Amount</th>
                            </tr>
                        </thead>
                        <tbody>
                            {data.transfers.map((t, idx) => (
                                <tr key={idx} className="compact-row">
                                    <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                                    <td style={{ textTransform: 'uppercase' }}>{t.studentName}</td>
                                    <td>{t.pinNo || t.studentId}</td>
                                    <td>{t.receiptNumber || '-'}</td>
                                    <td style={{ color: '#dc2626' }}>{t.sourceFeeHeadName} {t.sourceFeeHeadCode ? `(${t.sourceFeeHeadCode})` : ''}</td>
                                    <td style={{ color: '#16a34a', fontWeight: 'bold' }}>{t.targetFeeHeadName} {t.targetFeeHeadCode ? `(${t.targetFeeHeadCode})` : ''}</td>
                                    <td style={{ textAlign: 'right', fontWeight: 'bold' }}>₹{Number(t.amount || 0).toLocaleString('en-IN')}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {/* Footer Signatures — hidden on combined "print all" documents */}
            {!hideSignatures && (
                <div style={{ marginTop: '40px', display: 'flex', justifyContent: 'space-between', fontSize: '11px' }}>
                    <div style={{ textAlign: 'center' }}>
                        <p style={{ borderTop: '1px solid #000', width: '120px', paddingTop: '5px' }}>Cashier</p>
                    </div>
                    <div style={{ textAlign: 'center' }}>
                        <p style={{ borderTop: '1px solid #000', width: '120px', paddingTop: '5px' }}>Accountant/AO</p>
                    </div>
                    <div style={{ textAlign: 'center' }}>
                        <p style={{ borderTop: '1px solid #000', width: '120px', paddingTop: '5px' }}>Principal/Director</p>
                    </div>
                </div>
            )}
        </div>
    );
};

const GlobalSummaryPage = ({ data, dateRange, options = {} }) => {
    const { mode = 'all', allowedFeeHeads, selectedGroupName } = options || {};
    const { showCash, showBank } = paymentVisibility(options);

    const cashierSummaries = data.map(cashier => {
        const rawTransactions = cashier.transactions || [];
        const filteredTransactions = filterReportTransactions(rawTransactions, { mode, allowedFeeHeads })
            .filter(tx => tx.status !== 'cancelled');

        const cashAmt       = filteredTransactions.filter(tx => tx.transactionType === 'DEBIT' && isCashCollectionTx(tx)).reduce((acc, tx) => acc + (tx.amount || 0), 0);
        const bankAmt       = filteredTransactions.filter(tx => tx.transactionType === 'DEBIT' && isBankCollectionTx(tx)).reduce((acc, tx) => acc + (tx.amount || 0), 0);
        const concessionAmt = filteredTransactions.filter(tx => tx.transactionType === 'CREDIT').reduce((acc, tx) => acc + (tx.amount || 0), 0);
        // Count all active transactions (DEBIT + CREDIT, non-cancelled)
        const receiptsCount = filteredTransactions.length;

        return {
            username: cashier._id || 'N/A',
            empNo: cashier.empNo || 'N/A',
            receiptsCount,
            cashAmt,
            bankAmt,
            concessionAmt,
            netTotal: cashAmt + bankAmt
        };
    });

    const allTransactions = [];
    data.forEach(cashier => {
        const rawTransactions = cashier.transactions || [];
        const filteredTransactions = filterReportTransactions(rawTransactions, { mode, allowedFeeHeads })
            .filter(tx => tx.status !== 'cancelled');
        allTransactions.push(...filteredTransactions);
    });

    const collegeSummaryMap = {};
    allTransactions.forEach(tx => {
        const collegeName = tx.college || 'N/A';
        if (!collegeSummaryMap[collegeName]) {
            collegeSummaryMap[collegeName] = {
                cashAmt: 0,
                bankAmt: 0,
                concessionAmt: 0,
                netTotal: 0,
                receiptsCount: 0
            };
        }
        
        const amt = tx.amount || 0;
        if (tx.transactionType === 'DEBIT') {
            if (isCashCollectionTx(tx)) {
                collegeSummaryMap[collegeName].cashAmt += amt;
                collegeSummaryMap[collegeName].netTotal += amt;
            } else if (isBankCollectionTx(tx)) {
                collegeSummaryMap[collegeName].bankAmt += amt;
                collegeSummaryMap[collegeName].netTotal += amt;
            }
        } else if (tx.transactionType === 'CREDIT') {
            collegeSummaryMap[collegeName].concessionAmt += amt;
        }
        // Count every active transaction regardless of type
        collegeSummaryMap[collegeName].receiptsCount += 1;
    });

    const collegeSummaries = Object.entries(collegeSummaryMap).map(([collegeName, metrics]) => ({
        collegeName,
        ...metrics
    })).sort((a, b) => b.netTotal - a.netTotal);

    const globalTotals = cashierSummaries.reduce((acc, curr) => {
        acc.receiptsCount += curr.receiptsCount;
        acc.cashAmt += curr.cashAmt;
        acc.bankAmt += curr.bankAmt;
        acc.concessionAmt += curr.concessionAmt;
        acc.netTotal += curr.netTotal;
        return acc;
    }, { receiptsCount: 0, cashAmt: 0, bankAmt: 0, concessionAmt: 0, netTotal: 0 });

    return (
        <div className="p-8 font-sans text-black bg-white" style={{ fontFamily: 'Arial, sans-serif' }}>
            <style type="text/css" media="print">
                {`
                    @page { size: A4; margin: 10mm; }
                    body { -webkit-print-color-adjust: exact; }
                    .print-table { width: 100%; border-collapse: collapse; font-size: 10px; border: 2px solid #000; }
                    .print-table th, .print-table td { border: 1.5px solid #000; padding: 4px 8px; }
                    .print-table th { background-color: #f0f0f0; font-weight: bold; text-align: left; }
                    .print-header { text-align: center; border-bottom: 2px solid #000; padding-bottom: 10px; margin-bottom: 15px; }
                    .compact-row { line-height: 1.2; }
                `}
            </style>

            {/* Header */}
            <div className="print-header">
                <h1 style={{ fontSize: '18px', fontWeight: 'bold', margin: 0, textTransform: 'uppercase' }}>Pydah Group of Colleges</h1>
                <p style={{ margin: '4px 0', fontSize: '11px', fontWeight: 'bold' }}>
                    ALL CASHIERS DAILY FEE COLLECTION REPORT {selectedGroupName ? `[${selectedGroupName.toUpperCase()}]` : ''} {mode !== 'all' && mode !== 'none' && `(${mode === 'Online' ? 'BANK / ONLINE' : mode.toUpperCase()})`}
                </p>
            </div>

            {/* Info Row */}
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px', fontSize: '11px', borderBottom: '1px solid #ccc', paddingBottom: '8px' }}>
                <div>
                    <strong>Date Range:</strong> {dateRange.start.split('-').reverse().join('/')} - {dateRange.end.split('-').reverse().join('/')}
                </div>
                <div style={{ color: '#4b5563' }}>
                    <strong>Generated On:</strong> {new Date().toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })}
                </div>
            </div>

            {/* Table 1: Cashier-wise Summary */}
            <div style={{ marginBottom: '25px' }}>
                <h3 style={{ fontSize: '11px', fontWeight: 'bold', marginBottom: '8px', textTransform: 'uppercase', borderLeft: '4px solid #000', paddingLeft: '8px' }}>
                    Cashier-wise Consolidated Collections
                </h3>
                <table className="print-table">
                    <thead>
                        <tr>
                            <th style={{ width: '5%' }}>S.No</th>
                            <th style={{ width: '10%' }}>User ID</th>
                            <th style={{ width: '35%' }}>Cashier Name</th>
                            <th style={{ textAlign: 'center', width: '10%' }}>Receipts</th>
                            {showCash && <th style={{ textAlign: 'right', width: '12%' }}>Cash</th>}
                            {showBank && <th style={{ textAlign: 'right', width: '12%' }}>Bank</th>}
                            <th style={{ textAlign: 'right', width: '16%', fontWeight: 'bold' }}>Collection</th>
                        </tr>
                    </thead>
                    <tbody>
                        {cashierSummaries.map((summary, idx) => (
                            <tr key={idx} className="compact-row">
                                <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                                <td>{summary.empNo || 'N/A'}</td>
                                <td style={{ textTransform: 'uppercase' }}>{summary.username}</td>
                                <td style={{ textAlign: 'center' }}>{summary.receiptsCount}</td>
                                {showCash && <td style={{ textAlign: 'right' }}>₹{Number(summary.cashAmt).toLocaleString('en-IN')}</td>}
                                {showBank && <td style={{ textAlign: 'right' }}>₹{Number(summary.bankAmt).toLocaleString('en-IN')}</td>}
                                <td style={{ textAlign: 'right', fontWeight: 'bold' }}>₹{Number(summary.netTotal).toLocaleString('en-IN')}</td>
                            </tr>
                        ))}
                        <tr style={{ backgroundColor: '#e0e0e0', fontWeight: 'bold' }}>
                            <td colSpan={3}>TOTAL</td>
                            <td style={{ textAlign: 'center' }}>{globalTotals.receiptsCount}</td>
                            {showCash && <td style={{ textAlign: 'right' }}>₹{Number(globalTotals.cashAmt).toLocaleString('en-IN')}</td>}
                            {showBank && <td style={{ textAlign: 'right' }}>₹{Number(globalTotals.bankAmt).toLocaleString('en-IN')}</td>}
                            <td style={{ textAlign: 'right' }}>₹{Number(globalTotals.netTotal).toLocaleString('en-IN')}</td>
                        </tr>
                    </tbody>
                </table>
            </div>

            {/* Table 2: College-wise Summary */}
            <div style={{ marginBottom: '20px' }}>
                <h3 style={{ fontSize: '11px', fontWeight: 'bold', marginBottom: '8px', textTransform: 'uppercase', borderLeft: '4px solid #000', paddingLeft: '8px' }}>
                    College-wise Breakdown
                </h3>
                <table className="print-table">
                    <thead>
                        <tr>
                            <th style={{ width: '35%' }}>College Name</th>
                            <th style={{ textAlign: 'center', width: '10%' }}>Receipts</th>
                            {showCash && <th style={{ textAlign: 'right', width: '13%' }}>Cash</th>}
                            {showBank && <th style={{ textAlign: 'right', width: '13%' }}>Bank</th>}
                            <th style={{ textAlign: 'right', width: '14%' }}>Concessions</th>
                            <th style={{ textAlign: 'right', width: '15%', fontWeight: 'bold' }}>Collection</th>
                        </tr>
                    </thead>
                    <tbody>
                        {collegeSummaries.map((summary, idx) => (
                            <tr key={idx} className="compact-row">
                                <td>{summary.collegeName}</td>
                                <td style={{ textAlign: 'center' }}>{summary.receiptsCount}</td>
                                {showCash && <td style={{ textAlign: 'right' }}>₹{Number(summary.cashAmt).toLocaleString('en-IN')}</td>}
                                {showBank && <td style={{ textAlign: 'right' }}>₹{Number(summary.bankAmt).toLocaleString('en-IN')}</td>}
                                <td style={{ textAlign: 'right' }}>₹{Number(summary.concessionAmt).toLocaleString('en-IN')}</td>
                                <td style={{ textAlign: 'right', fontWeight: 'bold' }}>₹{Number(summary.netTotal).toLocaleString('en-IN')}</td>
                            </tr>
                        ))}
                        <tr style={{ backgroundColor: '#e0e0e0', fontWeight: 'bold' }}>
                            <td>TOTAL</td>
                            <td style={{ textAlign: 'center' }}>{globalTotals.receiptsCount}</td>
                            {showCash && <td style={{ textAlign: 'right' }}>₹{Number(globalTotals.cashAmt).toLocaleString('en-IN')}</td>}
                            {showBank && <td style={{ textAlign: 'right' }}>₹{Number(globalTotals.bankAmt).toLocaleString('en-IN')}</td>}
                            <td style={{ textAlign: 'right' }}>₹{Number(globalTotals.concessionAmt).toLocaleString('en-IN')}</td>
                            <td style={{ textAlign: 'right' }}>₹{Number(globalTotals.netTotal).toLocaleString('en-IN')}</td>
                        </tr>
                    </tbody>
                </table>
            </div>

            {/* No signatures on the global summary page — signatures appear on individual cashier pages only */}
        </div>
    );
};

const CashierReportTemplate = forwardRef(({ data, dateRange, options = {} }, ref) => {
    if (!data) return null;
    const isArray = Array.isArray(data) && data.length > 0;

    return (
        <div ref={ref}>
            {isArray ? (
                <>
                    {/* Consolidated starting summary page */}
                    <div style={{ pageBreakAfter: 'always' }}>
                        <GlobalSummaryPage data={data} dateRange={dateRange} options={options} />
                    </div>
                    {/* Individual reports */}
                    {data.filter(Boolean).map((cashierRow, index) => (
                        <div key={index} style={{ pageBreakAfter: index === data.length - 1 ? 'auto' : 'always' }}>
                            <SingleCashierReport data={cashierRow} dateRange={dateRange} options={options} hideGeneratedInfo={true} hideSignatures={true} />
                        </div>
                    ))}
                </>
            ) : (
                <SingleCashierReport data={data} dateRange={dateRange} options={options} />
            )}
        </div>
    );
});

export default CashierReportTemplate;
