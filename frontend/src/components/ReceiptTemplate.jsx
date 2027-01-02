import React, { forwardRef } from 'react';
import qrcode from 'qrcode-generator';

const buildQrSvg = (text) => {
    try {
        const qr = qrcode(0, 'M');
        qr.addData(String(text || ''));
        qr.make();
        return qr.createSvgTag({ cellSize: 2, margin: 0, scalable: true });
    } catch {
        return '';
    }
};

const ReceiptTemplate = forwardRef(({ transaction, transactions, relatedTransactions, student, totalDue, settings }, ref) => { // Accept settings
    // Determine the list of items to show (excluding transferred out transactions)
    let items = [];
    const list = relatedTransactions || transactions;
    if (list && list.length > 0) {
        const activeItems = list.filter(t => t.status !== 'transferred');
        items = activeItems.length > 0 ? activeItems : list;
    } else if (transaction) {
        items = [transaction];
    } else {
        return null;
    }

    const primary = items[0]; // Shared details
    const totalAmount = items.reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0);

    // Dynamic cell padding to ensure responsiveness to table length
    const cellPadding = items.length > 4 ? '3px 8px' : (items.length > 2 ? '4px 8px' : '5px 8px');
    const headerPadding = items.length > 4 ? '4px 8px' : '6px 8px';

    // Apply settings
    const showHeader = settings?.showCollegeHeader !== false; // Default true
    const maskedFeeHeads = settings?.maskedFeeHeads || [];
    const maskName = settings?.maskName || 'Processing Fee';

    // Configuration defaults if undefined
    const copies = settings?.copiesPerPage || 2;
    const isThermal = settings?.printType === 'THERMAL';
    const thermalWidth = settings?.thermalPaperWidth === '58mm' ? '58mm' : '80mm';
    const is58 = thermalWidth === '58mm';
    const publicOrigin = settings?.publicOrigin
        || ((typeof window !== 'undefined' && window.location?.origin) ? window.location.origin : '')
        || (typeof process !== 'undefined' && process.env ? (process.env.PUBLIC_APP_URL || process.env.FRONTEND_URL || '') : '');

    const formatStudentYears = (groupItems) => {
        const yrVals = [...new Set(groupItems.map(i => i?.studentYear).filter(Boolean))];
        const rawYr = yrVals.length > 0 ? yrVals : (student?.current_year ? [student.current_year] : []);
        if (rawYr.length === 0) return '';
        const formatted = rawYr.map(y => {
            const n = Number(y);
            if (!Number.isFinite(n) || n <= 0) return String(y);
            const sfx = n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
            return `${n}${sfx} Year`;
        }).join(', ');
        return ` (${formatted})`;
    };

    const ReceiptThermalCopy = ({ items, primary, totalAmount }) => {
        const baseFont = is58 ? '9px' : '10px';
        const smallFont = is58 ? '7.5px' : '8.5px';
        const titleFont = is58 ? '11px' : '12px';
        const labelWidth = is58 ? '52px' : '60px';
        const createdDate = primary.createdAt ? new Date(primary.createdAt) : new Date();
        const formattedDate = createdDate.toLocaleDateString('en-IN');
        const formattedTime = createdDate.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });

        return (
            <div style={{
                width: '100%',
                padding: is58 ? '2mm 2mm' : '2.5mm 3mm',
                boxSizing: 'border-box',
                fontFamily: "'Inter', 'Segoe UI', Roboto, monospace, sans-serif",
                fontSize: baseFont,
                lineHeight: '1.35',
                color: '#000',
                backgroundColor: '#fff'
            }}>
                {/* Header */}
                <div style={{ textAlign: 'center', paddingBottom: '5px', borderBottom: '1.5px dashed #000' }}>
                    {showHeader && (
                        <div style={{ fontSize: titleFont, fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.2px', lineHeight: '1.2' }}>
                            {student.college || 'PYDAH COLLEGE OF ENGINEERING'}
                        </div>
                    )}
                    <div style={{
                        marginTop: showHeader ? '2px' : '0',
                        fontWeight: '800',
                        fontSize: is58 ? '9.5px' : '11px',
                        textTransform: 'uppercase',
                        letterSpacing: '0.5px'
                    }}>
                        FEE RECEIPT
                    </div>
                </div>

                {/* Receipt & Student Info */}
                <div style={{ padding: '6px 0', borderBottom: '1.5px dashed #000', fontSize: smallFont, display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '6px' }}>
                        <span style={{ fontWeight: '600', width: labelWidth, flexShrink: 0 }}>Name</span>
                        <strong style={{ textTransform: 'uppercase', textAlign: 'right', wordBreak: 'break-word', minWidth: 0 }}>{student.student_name}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '6px' }}>
                        <span style={{ fontWeight: '600', width: labelWidth, flexShrink: 0 }}>PIN / Adm</span>
                        <strong style={{ textAlign: 'right', wordBreak: 'break-word', minWidth: 0 }}>{student.pin_no || '-'} / {student.admission_number}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '6px' }}>
                        <strong style={{ flex: 1, wordBreak: 'break-word', minWidth: 0 }}>
                            {student.course} - {student.branch}
                        </strong>
                        <span style={{ textAlign: 'right', flexShrink: 0, whiteSpace: 'nowrap' }}>
                            <span style={{ fontWeight: '600' }}>Mode: </span>
                            <strong style={{ textTransform: 'uppercase' }}>{items[0].paymentMode}</strong>
                            {['Payment Gateway', 'UPI'].includes(items[0].paymentMode) && (items[0].referenceNo || items[0].gatewayPaymentId) && (
                                <span style={{ display: 'block', fontFamily: 'monospace', fontSize: is58 ? '7.5px' : '8px', color: '#222' }}>
                                    Ref: {items[0].referenceNo || items[0].gatewayPaymentId}
                                </span>
                            )}
                        </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '6px' }}>
                        <strong style={{ fontFamily: 'monospace', fontSize: is58 ? '8.5px' : '9.5px', textAlign: 'left', whiteSpace: 'nowrap', flexShrink: 0 }}>
                            {primary.receiptNumber}
                        </strong>
                        <span style={{ fontWeight: '600', textAlign: 'right', whiteSpace: 'nowrap', flexShrink: 0 }}>
                            {formattedDate}
                        </span>
                    </div>
                </div>

                {/* Fee Particulars */}
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: smallFont, marginTop: '5px', tableLayout: 'fixed' }}>
                    <thead>
                        <tr style={{ borderBottom: '1px solid #000' }}>
                            <th style={{ textAlign: 'left', padding: '3px 2px', fontWeight: '800', width: is58 ? '18px' : '22px' }}>#</th>
                            <th style={{ textAlign: 'left', padding: '3px 2px', fontWeight: '800' }}>Particulars</th>
                            <th style={{ textAlign: 'right', padding: '3px 2px', fontWeight: '800', width: is58 ? '52px' : '64px' }}>Amt (₹)</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.map((item, index) => {
                            const feeHeadId = String(item.feeHead?._id || item.feeHead || '');
                            const isMasked = maskedFeeHeads.some(id => String(id) === feeHeadId);
                            const displayName = isMasked ? maskName : (item.feeHead?.name || 'Fee');
                            return (
                                <tr key={index} style={{ borderBottom: '1px dotted #999' }}>
                                    <td style={{ padding: '3.5px 2px', verticalAlign: 'top' }}>{index + 1}.</td>
                                    <td style={{ padding: '3.5px 2px', verticalAlign: 'top', wordBreak: 'break-word' }}>
                                        <div style={{ fontWeight: '700' }}>{displayName}</div>
                                        {item.remarks && (
                                            <div style={{ fontSize: is58 ? '7px' : '7.5px', fontStyle: 'italic', marginTop: '1px', lineHeight: '1.3', overflowWrap: 'anywhere' }}>
                                                {String(item.remarks).replace(/Subjects:\s*([^()•]+)$/i, (_, list) => {
                                                    const count = list.split(',').map(s => s.trim()).filter(Boolean).length;
                                                    return count > 0 ? `Subjects (${count}): ${list.trim()}` : `Subjects: ${list}`;
                                                })}
                                            </div>
                                        )}
                                    </td>
                                    <td style={{ padding: '3.5px 2px', textAlign: 'right', fontWeight: '700', verticalAlign: 'top', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                                        {Number(item.amount || 0).toLocaleString('en-IN')}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>

                {/* Total */}
                <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    borderTop: '1.5px solid #000',
                    borderBottom: '1.5px solid #000',
                    padding: '5px 2px',
                    marginTop: '4px',
                    fontWeight: '900',
                    fontSize: is58 ? '10px' : '11px',
                    fontVariantNumeric: 'tabular-nums'
                }}>
                    <span>TOTAL PAID</span>
                    <span>₹{totalAmount.toLocaleString('en-IN')}</span>
                </div>

                {/* Footer */}
                <div style={{ textAlign: 'center', marginTop: '5px', fontSize: is58 ? '6.5px' : '7.5px' }}>
                    <div style={{ fontWeight: '700', letterSpacing: '0.2px' }}>Powered by Campo · www.campo.co.in</div>
                </div>
            </div>
        );
    };

    // Helper component for a single receipt copy
    const ReceiptOneCopy = ({ copyTitle, items, primary, totalAmount, cellPadding, headerPadding }) => {
        const verifyUrl = `${publicOrigin}/public/verify-receipt?receipt=${encodeURIComponent(primary.receiptNumber || '')}`;
        return (
        <div style={{
            padding: '2.5mm 6mm',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-start',
            boxSizing: 'border-box',
            fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
            color: '#000'
        }}>
            <div>
            {/* Header Section */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '5px', borderBottom: '2px solid #000', width: '100%', boxSizing: 'border-box' }}>
                {showHeader ? (
                    <>
                        {/* Left: Logo */}
                        <div style={{ width: '70px', display: 'flex', alignItems: 'center', justifyContent: 'flex-start', flexShrink: 0 }}>
                            <img src="https://static.wixstatic.com/media/bfee2e_7d499a9b2c40442e85bb0fa99e7d5d37~mv2.png/v1/fill/w_162,h_89,al_c,q_85,usm_0.66_1.00_0.01,enc_avif,quality_auto/logo1.png" alt="Logo" style={{ height: '38px', width: 'auto', objectFit: 'contain' }} />
                        </div>
                        
                        {/* Center: College Name */}
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '0 6px' }}>
                            <h1 style={{ 
                                fontFamily: "'Outfit', sans-serif", 
                                fontSize: '13.5px', 
                                fontWeight: '800', 
                                margin: 0, 
                                color: '#000',
                                textTransform: 'uppercase',
                                letterSpacing: '0.2px',
                                lineHeight: '1.35'
                            }}>
                                {student.college || 'PYDAH COLLEGE OF ENGINEERING'}
                            </h1>
                            <p style={{ fontSize: '7.5px', color: '#000', margin: '1px 0 0 0', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                                Kakinada, Andhra Pradesh
                            </p>
                        </div>
                        
                        {/* Right: Fee Receipt label */}
                        <div style={{ width: '85px', textAlign: 'right', display: 'flex', flexDirection: 'column', justifyContent: 'center', flexShrink: 0 }}>
                            <h2 style={{ fontSize: '11px', fontWeight: '800', color: '#000', margin: 0, textTransform: 'uppercase', letterSpacing: '0.2px' }}>
                                Fee Receipt
                            </h2>
                            <p style={{ fontSize: '7.5px', color: '#000', fontWeight: '700', margin: '1px 0 0 0', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                                {copyTitle}
                            </p>
                        </div>
                    </>
                ) : (
                    <>
                        <div style={{ width: '80px', flexShrink: 0 }}>
                            <span style={{ fontSize: '8px', fontWeight: '700', color: '#000', textTransform: 'uppercase' }}>{copyTitle}</span>
                        </div>
                        <div style={{ flex: 1 }}></div>
                        <div style={{ width: '85px', textAlign: 'right', flexShrink: 0 }}>
                            <h2 style={{ fontSize: '11px', fontWeight: '800', color: '#000', margin: 0, textTransform: 'uppercase', letterSpacing: '0.2px' }}>
                                Fee Receipt
                            </h2>
                            <p style={{ fontSize: '7.5px', color: '#000', fontWeight: '700', margin: '1px 0 0 0', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                                {copyTitle}
                            </p>
                        </div>
                    </>
                )}
            </div>

            {/* Information Box (Ledger Style) */}
            <div style={{ 
                border: '1.5px solid #000', 
                borderRadius: '6px', 
                margin: '6px 0',
                fontSize: '8px',
                color: '#000',
                backgroundColor: '#ffffff',
                display: 'flex',
                justifyContent: 'space-between',
                padding: '5px 10px',
                boxSizing: 'border-box'
            }}>
                {/* Col 1 */}
                <div style={{ flex: '1 1 28%', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <svg style={{ width: '15px', height: '15px', flexShrink: 0 }} fill="currentColor" viewBox="0 0 24 24">
                            <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6zm-1 1.5L18.5 9H13V3.5zM9 17a1 1 0 010-2h6a1 1 0 010 2H9zm0-4a1 1 0 010-2h6a1 1 0 010 2H9z" />
                        </svg>
                        <div>
                            <div style={{ fontSize: '6.5px', color: '#555', fontWeight: '600' }}>Receipt No.</div>
                            <strong style={{ fontSize: '8.5px' }}>{primary.receiptNumber}</strong>
                        </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <svg style={{ width: '15px', height: '15px', flexShrink: 0 }} fill="currentColor" viewBox="0 0 24 24">
                            <path d="M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2V6a2 2 0 00-2-2zm0 16H5V9h14v11zM7 11h2v2H7zm4 0h2v2h-2zm4 0h2v2h-2zm-8 4h2v2H7zm4 0h2v2h-2z" />
                        </svg>
                        <div>
                            <div style={{ fontSize: '6.5px', color: '#555', fontWeight: '600' }}>Date</div>
                            <strong style={{ fontSize: '8.5px' }}>{new Date(primary.createdAt).toLocaleDateString('en-IN')}</strong>
                        </div>
                    </div>
                </div>

                {/* Divider */}
                <div style={{ borderLeft: '1px dashed #bbb', margin: '0 8px' }}></div>

                {/* Col 2 */}
                <div style={{ flex: '1 1 38%', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <svg style={{ width: '15px', height: '15px', flexShrink: 0 }} fill="currentColor" viewBox="0 0 24 24">
                            <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z" />
                        </svg>
                        <div>
                            <div style={{ fontSize: '6.5px', color: '#555', fontWeight: '600' }}>Student Name</div>
                            <strong style={{ fontSize: '8.5px', textTransform: 'uppercase' }}>{student.student_name}</strong>
                        </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <svg style={{ width: '15px', height: '15px', flexShrink: 0 }} fill="currentColor" viewBox="0 0 24 24">
                            <path d="M20 4H4a2 2 0 00-2 2v12a2 2 0 002 2h16a2 2 0 002-2V6a2 2 0 00-2-2zm-8 3a3 3 0 110 6 3 3 0 010-6zm-5 10c0-1.657 2.239-3 5-3s5 1.343 5 3H7zm11-7h2v2h-2zm0-3h2v2h-2z" />
                        </svg>
                        <div>
                            <div style={{ fontSize: '6.5px', color: '#555', fontWeight: '600' }}>PIN / Roll No.</div>
                            <strong style={{ fontSize: '8.5px' }}>{student.pin_no || '-'}</strong>
                        </div>
                    </div>
                </div>

                {/* Divider */}
                <div style={{ borderLeft: '1px dashed #bbb', margin: '0 8px' }}></div>

                {/* Col 3 */}
                <div style={{ flex: '1 1 34%', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <svg style={{ width: '15px', height: '15px', flexShrink: 0 }} fill="currentColor" viewBox="0 0 24 24">
                            <path d="M17 2H7a2 2 0 00-2 2v18h14V4a2 2 0 00-2-2zM9 16H7v-2h2v2zm0-4H7v-2h2v2zm0-4H7V6h2v2zm4 8h-2v-2h2v2zm0-4h-2v-2h2v2zm0-4h-2V6h2v2zm4 8h-2v-2h2v2zm0-4h-2v-2h2v2zm0-4h-2V6h2v2z" />
                        </svg>
                        <div>
                            <div style={{ fontSize: '6.5px', color: '#555', fontWeight: '600' }}>Admission No.</div>
                            <strong style={{ fontSize: '8.5px' }}>{student.admission_number}</strong>
                        </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <svg style={{ width: '15px', height: '15px', flexShrink: 0 }} fill="currentColor" viewBox="0 0 24 24">
                            <path d="M12 3L1 9l11 6 9-4.91V17h2V9L12 3zm-5 9.18V16l5 2.72L17 16v-3.82l-5 2.72-5-2.72z" />
                        </svg>
                        <div>
                            <div style={{ fontSize: '6.5px', color: '#555', fontWeight: '600' }}>Course / Branch / Year</div>
                            <strong style={{ fontSize: '8.5px' }}>
                                {student.course} - {student.branch}
                                {(() => {
                                    const yrVals = [...new Set(items.map(i => i?.studentYear).filter(Boolean))];
                                    const rawYr = yrVals.length > 0 ? yrVals : (student?.current_year ? [student.current_year] : []);
                                    if (rawYr.length === 0) return '';
                                    const formatted = rawYr.map(y => {
                                        const n = Number(y);
                                        if (!Number.isFinite(n) || n <= 0) return String(y);
                                        const sfx = n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
                                        return `${n}${sfx} Year`;
                                    }).join(', ');
                                    return ` (${formatted})`;
                                })()}
                            </strong>
                        </div>
                    </div>
                </div>
            </div>

            {/* Fees Table */}
            <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-start' }}>
                <div style={{ border: '1.5px solid #000', borderRadius: '6px', overflow: 'hidden' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '8.5px', color: '#000' }}>
                        <thead>
                            <tr style={{ backgroundColor: '#f3f4f6', color: '#000000' }}>
                                <th style={{ padding: headerPadding, textAlign: 'center', fontWeight: '700', width: '40px', borderRight: '1px solid #000', borderBottom: '1.5px solid #000' }}>S.No</th>
                                <th style={{ padding: headerPadding, textAlign: 'left', fontWeight: '700', borderRight: '1px solid #000', borderBottom: '1.5px solid #000' }}>Particulars / Fee Description</th>
                                <th style={{ padding: headerPadding, textAlign: 'right', fontWeight: '700', width: '95px', borderBottom: '1.5px solid #000' }}>Amount (₹)</th>
                            </tr>
                        </thead>
                        <tbody>
                            {items.map((item, index) => {
                                const feeHeadId = String(item.feeHead?._id || item.feeHead || '');
                                const isMasked = maskedFeeHeads.some(id => String(id) === feeHeadId);
                                const displayName = isMasked ? maskName : (item.feeHead?.name || 'Fee');

                                return (
                                    <tr key={index} style={{ borderBottom: '1px solid #000' }}>
                                        <td style={{ padding: cellPadding, textAlign: 'center', borderRight: '1px solid #000', fontWeight: '500' }}>{index + 1}</td>
                                        <td style={{ padding: cellPadding, borderRight: '1px solid #000' }}>
                                            <div style={{ fontWeight: '700' }}>{displayName}</div>
                                            {item.remarks && <div style={{ fontSize: '7px', fontStyle: 'italic', color: '#333', marginTop: '1px' }}>{item.remarks}</div>}
                                        </td>
                                        <td style={{ padding: cellPadding, textAlign: 'right', fontWeight: '700', fontSize: '9px' }}>{item.amount.toLocaleString('en-IN')}</td>
                                    </tr>
                                );
                            })}

                            {/* TOTAL Row */}
                            <tr style={{ backgroundColor: '#ffffff', fontWeight: '800', borderTop: '1.5px solid #000' }}>
                                <td colSpan="2" style={{ padding: cellPadding, textAlign: 'right', borderRight: '1px solid #000', fontSize: '9px', letterSpacing: '0.2px' }}>TOTAL AMOUNT PAID</td>
                                <td style={{ padding: cellPadding, textAlign: 'right', fontSize: '10px', fontWeight: '900' }}>₹{totalAmount.toLocaleString('en-IN')}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>

            </div>

            {/* Footer Elements (Verification, Signature & Info) */}
            <div>
                <div style={{ marginTop: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', boxSizing: 'border-box', width: '100%' }}>
                    {/* Left side: Local Vector QR Code Verification Box */}
                    <div style={{ border: '1.5px solid #000', borderRadius: '6px', padding: '4px 7px', display: 'flex', alignItems: 'center', gap: '7px', flexShrink: 0, backgroundColor: '#fff' }}>
                        <div
                            style={{ width: '48px', height: '48px', padding: '2px', backgroundColor: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                            dangerouslySetInnerHTML={{ __html: buildQrSvg(verifyUrl) }}
                        />
                        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                            <div style={{ fontSize: '6.5px', fontWeight: '800', color: '#000', letterSpacing: '0.3px' }}>SCAN TO VERIFY</div>
                            <div style={{ fontSize: '6.5px', color: '#555', marginTop: '1px' }}>Receipt No.</div>
                            <strong style={{ fontSize: '7.5px', color: '#000', fontFamily: 'monospace' }}>{primary.receiptNumber}</strong>
                        </div>
                    </div>

                    {/* Center: Payment Mode */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '7px', border: '1px solid #d1d5db', borderRadius: '6px', padding: '6px 14px', backgroundColor: '#fafafa' }}>
                        <div style={{ border: '1.5px solid #000', borderRadius: '50%', width: '18px', height: '18px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                            <span style={{ fontSize: '9.5px', fontWeight: '800' }}>₹</span>
                        </div>
                        <div>
                            <div style={{ fontSize: '6.5px', color: '#555', fontWeight: '600', lineHeight: '1.1' }}>Payment Mode</div>
                            <strong style={{ fontSize: '8px', color: '#000', display: 'block', marginTop: '1px' }}>{items[0].paymentMode}</strong>
                            {['Payment Gateway', 'UPI'].includes(items[0].paymentMode) && (items[0].referenceNo || items[0].gatewayPaymentId) && (
                                <div style={{ fontSize: '6.5px', color: '#444', fontFamily: 'monospace', marginTop: '1px', wordBreak: 'break-all' }}>
                                    Ref: {items[0].referenceNo || items[0].gatewayPaymentId}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Right side: Authorized Signatory */}
                    <div style={{ textAlign: 'center', width: '130px', flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end' }}>
                        <div style={{ height: '20px' }}></div>
                        <div style={{ width: '100%', borderTop: '1.5px solid #000', paddingTop: '2px' }}>
                            <p style={{ fontSize: '8px', fontWeight: '800', color: '#000', margin: '0 0 1px 0', textTransform: 'uppercase', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {primary.collectedByName || 'PADALA AJAYAKUMAR'}
                            </p>
                            <p style={{ fontSize: '6.5px', color: '#555', fontWeight: '600', margin: 0 }}>
                                Authorized Signatory
                            </p>
                        </div>
                    </div>
                </div>

                {/* Note & Contact Details Bottom Bar */}
                <div style={{ borderTop: '1px solid #000', paddingTop: '4px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '6.5px', color: '#000', fontWeight: '600', marginTop: '7px' }}>
                    <span style={{ fontStyle: 'italic', fontWeight: '500' }}>Note: Preserve this receipt for future reference.</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontWeight: '700', textTransform: 'uppercase', color: '#000', fontSize: '6.5px', letterSpacing: '0.3px' }}>
                        <svg style={{ width: '11px', height: '11px', flexShrink: 0 }} fill="currentColor" viewBox="0 0 24 24">
                            <path d="M20 3H4a2 2 0 00-2 2v11a2 2 0 002 2h7v2H8v2h8v-2h-3v-2h7a2 2 0 002-2V5a2 2 0 00-2-2zm0 13H4V5h16v11z" />
                        </svg>
                        Powered by Campo
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                        <svg style={{ width: '12px', height: '12px', flexShrink: 0 }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 019-9" />
                        </svg>
                        <span>www.campo.co.in</span>
                    </div>
                </div>
            </div>
        </div>
        );
    };

    // Configuration defaults if undefined
    const paperSizeStr = settings?.paperSize || 'A4';
    const orientation = (settings?.orientation || 'portrait').toString().toLowerCase();

    // Determine layout variables
    // If paperSize is set to 'A5' or 'auto', let the browser offer native dialog options.
    // Otherwise include orientation (e.g. 'A4 landscape') which modern browsers understand for @page.
    let pageCssSize;
    if (isThermal) {
        pageCssSize = `${thermalWidth} auto`;
    } else if (paperSizeStr === 'auto') {
        pageCssSize = 'auto';
    } else {
        pageCssSize = paperSizeStr + (orientation === 'landscape' ? ' landscape' : '');
    }

    // For container heights in percentages to prevent page-overflow in print media
    const copyHeight = copies === 1 ? '100%' : '49%';

    // Group items by receiptNumber to print separate pages per receipt number
    const groupedReceipts = {};
    items.forEach(item => {
        const rn = item.receiptNumber || 'TEMP';
        if (!groupedReceipts[rn]) {
            groupedReceipts[rn] = [];
        }
        groupedReceipts[rn].push(item);
    });
    const receiptGroups = Object.values(groupedReceipts);

    return (
        <div ref={ref} style={{
            width: isThermal ? thermalWidth : '100%',
            backgroundColor: 'white',
            fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
            color: '#000',
            margin: '0 auto',
            boxSizing: 'border-box'
        }}>
            <style type="text/css">
                {`
                    @import url('https://fonts.googleapis.com/css2?family=Outfit:wght@800&family=Inter:wght@400;500;600;700;800&display=swap');
                `}
            </style>
            <style type="text/css" media="print">
                {`
                    @import url('https://fonts.googleapis.com/css2?family=Outfit:wght@800&family=Inter:wght@400;500;600;700;800&display=swap');
                    @page { size: ${pageCssSize}; margin: ${isThermal ? '2mm' : '5mm'}; }
                    html, body { -webkit-print-color-adjust: exact; margin: 0; padding: 0; }
                    .receipt-page { page-break-after: always; ${!isThermal && copies === 2 ? 'height: 100vh; display: flex; flex-direction: column; justify-content: space-between;' : ''} box-sizing: border-box; }
                    .receipt-page:last-child { page-break-after: avoid; }
                `}
            </style>

            {receiptGroups.map((groupItems, groupIndex) => {
                const groupPrimary = groupItems[0];
                const groupTotalAmount = groupItems.reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0);
                const groupCellPadding = groupItems.length > 4 ? '3px 8px' : (groupItems.length > 2 ? '4px 8px' : '5px 8px');
                const groupHeaderPadding = groupItems.length > 4 ? '4px 8px' : '6px 8px';

                if (isThermal) {
                    return (
                        <div key={groupIndex} className="receipt-page">
                            <ReceiptThermalCopy
                                copyTitle="STUDENT COPY"
                                items={groupItems}
                                primary={groupPrimary}
                                totalAmount={groupTotalAmount}
                            />
                            {copies === 2 && (
                                <>
                                    <div style={{
                                        borderBottom: '1.5px dashed #000',
                                        margin: '4mm 2mm',
                                        textAlign: 'center',
                                        fontSize: '7px',
                                        lineHeight: '0.1em'
                                    }}>
                                        <span style={{ background: '#fff', padding: '0 4px', color: '#555' }}>✂ CUT HERE</span>
                                    </div>
                                    <ReceiptThermalCopy
                                        copyTitle="OFFICE COPY"
                                        items={groupItems}
                                        primary={groupPrimary}
                                        totalAmount={groupTotalAmount}
                                    />
                                </>
                            )}
                        </div>
                    );
                }

                return (
                    <div key={groupIndex} className="receipt-page">
                        {/* Copy 1: Student Copy */}
                        <div style={{ height: copyHeight, position: 'relative', boxSizing: 'border-box' }}>
                            <ReceiptOneCopy 
                                copyTitle="STUDENT COPY" 
                                items={groupItems}
                                primary={groupPrimary}
                                totalAmount={groupTotalAmount}
                                cellPadding={groupCellPadding}
                                headerPadding={groupHeaderPadding}
                            />

                            {/* Dotted Separator Line (Only show if we have a second copy below) */}
                            {copies === 2 && (
                                <div style={{
                                    position: 'absolute',
                                    bottom: 0,
                                    left: '20px',
                                    right: '20px',
                                    borderBottom: '2px dashed #000'
                                }}></div>
                            )}
                        </div>

                        {/* Copy 2: Office Copy (Only if requested) */}
                        {copies === 2 && (
                            <div style={{ height: copyHeight, paddingTop: '15px', boxSizing: 'border-box' }}>
                                <ReceiptOneCopy 
                                    copyTitle="OFFICE COPY" 
                                    items={groupItems}
                                    primary={groupPrimary}
                                    totalAmount={groupTotalAmount}
                                    cellPadding={groupCellPadding}
                                    headerPadding={groupHeaderPadding}
                                />
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
});

export default ReceiptTemplate;
