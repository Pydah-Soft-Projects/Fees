import React, { useState, useEffect, useCallback } from 'react';
import Swal from 'sweetalert2';
import {
  ArrowLeftRight,
  Building2,
  Code2,
  History,
  PlusCircle,
  RefreshCw,
  Save,
  Send,
  Settings2,
  TriangleAlert,
  Wallet,
} from 'lucide-react';
import Sidebar from './Sidebar';
import api from '../lib/api';

const getTodayIst = () => {
  const now = new Date();
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
};

const formatCurrency = (val) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(Number(val) || 0);

const TallyIntegration = () => {
  const [activeTab, setActiveTab] = useState('push');
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [fetchingMasters, setFetchingMasters] = useState(false);
  const [creatingLedgerFor, setCreatingLedgerFor] = useState(null);
  const [showXml, setShowXml] = useState(false);

  // Filters for Daily Cash Push
  const [startDate, setStartDate] = useState(getTodayIst);
  const [selectedCollege, setSelectedCollege] = useState('');

  // Data
  const [colleges, setColleges] = useState([]);
  const [tallyUrl, setTallyUrl] = useState('http://localhost:9000');
  const [collegeMappings, setCollegeMappings] = useState([]);
  const [feeHeadLedgers, setFeeHeadLedgers] = useState([]);
  const [splitByFeeHead, setSplitByFeeHead] = useState(true);
  const [tallyCompanies, setTallyCompanies] = useState([]);
  const [tallyLedgersByCompany, setTallyLedgersByCompany] = useState({});
  const [tallyStatus, setTallyStatus] = useState(null);
  const [preview, setPreview] = useState(null);
  const [logs, setLogs] = useState([]);

  const loadConfig = useCallback(async () => {
    setLoadingConfig(true);
    try {
      const res = await api.get('/tally/config');
      const { config, colleges: cols = [], feeHeads: fh = [] } = res.data;
      setColleges(cols);
      setTallyUrl(config?.tallyUrl || 'http://localhost:9000');
      setSplitByFeeHead(config?.splitByFeeHead !== false);

      const existingMap = new Map(
        (config?.collegeMappings || []).map((m) => [m.college, m])
      );

      const merged = cols.map((col) => {
        const saved = existingMap.get(col);
        return {
          college: col,
          tallyCompany: saved?.tallyCompany || '',
          cashLedger: saved?.cashLedger || 'Cash',
          incomeLedger: saved?.incomeLedger || 'Fee Collection',
        };
      });
      setCollegeMappings(merged);

      const existingFhMap = new Map(
        (config?.feeHeadLedgers || []).map((item) => [String(item.feeHeadId), item.tallyLedgerName || ''])
      );
      setFeeHeadLedgers(
        fh.map((head) => ({
          feeHeadId: head._id,
          feeHeadName: head.name,
          tallyLedgerName: existingFhMap.get(String(head._id)) ?? '',
        }))
      );

      if (cols.length > 0 && !selectedCollege) {
        setSelectedCollege(cols[0]);
      }
    } catch (error) {
      console.error('Failed to load Tally config:', error);
      Swal.fire('Error', error.response?.data?.message || 'Failed to load Tally configuration', 'error');
    } finally {
      setLoadingConfig(false);
    }
  }, [selectedCollege]);

  const currentMapping = collegeMappings.find((m) => m.college === selectedCollege) || null;

  const loadPreview = useCallback(async () => {
    if (!selectedCollege) return;
    setLoadingPreview(true);
    try {
      const mapping = collegeMappings.find((m) => m.college === selectedCollege);
      const res = await api.get('/tally/preview', {
        params: {
          startDate,
          endDate: startDate,
          college: selectedCollege,
          cashOnly: 'true',
          splitByFeeHead: String(splitByFeeHead),
          ...(mapping?.tallyCompany ? { tallyCompany: mapping.tallyCompany } : {}),
          ...(mapping?.cashLedger ? { cashLedger: mapping.cashLedger } : {}),
          ...(mapping?.incomeLedger ? { incomeLedger: mapping.incomeLedger } : {}),
        },
      });
      setPreview(res.data);
    } catch (error) {
      console.error('Failed to load Tally preview:', error);
    } finally {
      setLoadingPreview(false);
    }
  }, [startDate, selectedCollege, collegeMappings, splitByFeeHead]);

  const loadLogs = useCallback(async () => {
    try {
      const res = await api.get('/tally/logs');
      setLogs(res.data || []);
    } catch (error) {
      console.error('Failed to load Tally logs:', error);
    }
  }, []);

  useEffect(() => {
    loadConfig();
    loadLogs();
  }, [loadConfig, loadLogs]);

  useEffect(() => {
    if (!loadingConfig && selectedCollege) {
      loadPreview();
    }
  }, [loadingConfig, selectedCollege, loadPreview]);

  const handleFetchFromTally = async (targetCompany) => {
    setFetchingMasters(true);
    try {
      const res = await api.post('/tally/masters', {
        tallyUrl,
        companyName: targetCompany || '',
      });
      const { connected, companies = [], selectedCompany = '', ledgers = [], message } = res.data;
      setTallyCompanies(companies);
      if (selectedCompany) {
        setTallyLedgersByCompany((prev) => ({ ...prev, [selectedCompany]: ledgers }));
      }
      setTallyStatus({ ok: connected && companies.length > 0, text: message });

      if (companies.length === 0) {
        Swal.fire('Open a Company in Tally', message, 'info');
      } else if (!targetCompany) {
        Swal.fire({
          icon: 'success',
          title: 'Connected to Tally',
          text: message,
          timer: 2200,
          showConfirmButton: false,
        });
      }
    } catch (error) {
      const msg = error.response?.data?.message || 'Could not connect to Tally on port 9000.';
      setTallyStatus({ ok: false, text: msg });
      Swal.fire('Tally Connection Failed', msg, 'warning');
    } finally {
      setFetchingMasters(false);
    }
  };

  const handleSaveSetup = async (e) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      await api.put('/tally/config', {
        tallyUrl,
        collegeMappings,
        feeHeadLedgers,
        splitByFeeHead,
      });
      Swal.fire({
        icon: 'success',
        title: 'Saved',
        text: 'College & Fee Head Tally mappings saved.',
        timer: 1800,
        showConfirmButton: false,
      });
      loadPreview();
    } catch (error) {
      Swal.fire('Error', error.response?.data?.message || 'Failed to save setup', 'error');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleCreateFeeHeadLedger = async (headRow) => {
    const targetCompany = currentMapping?.tallyCompany || collegeMappings.find((m) => m.tallyCompany)?.tallyCompany;
    if (!targetCompany) {
      Swal.fire('Select Company', 'Please map at least one College to a Tally Company first.', 'info');
      return;
    }
    const ledgerName = (headRow.tallyLedgerName || headRow.feeHeadName).trim();
    setCreatingLedgerFor(`fh:${headRow.feeHeadId}`);
    try {
      const res = await api.post('/tally/create-ledger', {
        tallyUrl,
        companyName: targetCompany,
        ledgerName,
        parentGroup: 'Indirect Incomes',
      });
      Swal.fire('Ledger Ready', res.data.message, 'success');
      handleFetchFromTally(targetCompany);
    } catch (error) {
      Swal.fire('Could Not Create Ledger', error.response?.data?.message || 'Tally error', 'error');
    } finally {
      setCreatingLedgerFor(null);
    }
  };

  const handleCreateIncomeLedger = async (row) => {
    if (!row.tallyCompany) {
      Swal.fire('Select Company', 'Please select a Tally Company for this college first.', 'info');
      return;
    }
    const ledgerName = (row.incomeLedger || 'Fee Collection').trim();
    setCreatingLedgerFor(row.college);
    try {
      const res = await api.post('/tally/create-ledger', {
        tallyUrl,
        companyName: row.tallyCompany,
        ledgerName,
        parentGroup: 'Indirect Incomes',
      });
      Swal.fire('Ledger Ready', res.data.message, 'success');
      // Refresh ledgers for that company
      handleFetchFromTally(row.tallyCompany);
    } catch (error) {
      Swal.fire('Could Not Create Ledger', error.response?.data?.message || 'Tally error', 'error');
    } finally {
      setCreatingLedgerFor(null);
    }
  };

  const handlePushCashToTally = async () => {
    if (!currentMapping?.tallyCompany) {
      Swal.fire('Setup Required', `Please map "${selectedCollege}" to a Tally Company in the Setup tab first.`, 'info');
      setActiveTab('setup');
      return;
    }
    if (!preview?.vouchers?.length) {
      Swal.fire('No Cash Collection', `No active Cash transactions found for ${selectedCollege} on ${startDate}.`, 'info');
      return;
    }

    const isDuplicate = Boolean(preview?.alreadyPushed);
    const creditSummary = (preview.vouchers[0]?.creditEntries || [])
      .map((c) => `<li><code>${c.ledgerName}</code>: <b>${formatCurrency(c.amount)}</b></li>`)
      .join('');

    const confirm = await Swal.fire({
      title: isDuplicate ? 'Already Pushed — Push Again?' : 'Push Cash Voucher to Tally?',
      html: `
        <div style="text-align:left;font-size:14px;">
          ${isDuplicate ? `<p style="color:#b45309;background:#fef3c7;padding:8px;border-radius:6px;margin-bottom:10px;"><b>Warning:</b> This date &amp; college was already pushed on ${new Date(preview.alreadyPushed.pushedAt).toLocaleString('en-IN')}. Pushing again will create a duplicate voucher in Tally.</p>` : ''}
          <p><b>College:</b> ${selectedCollege}</p>
          <p><b>Tally Company:</b> ${currentMapping.tallyCompany}</p>
          <p><b>Date:</b> ${startDate}</p>
          <p><b>Debit:</b> <code>${currentMapping.cashLedger}</code> — <b>${formatCurrency(preview.summary.cashTotal)}</b></p>
          <p style="margin-top:6px;"><b>Credit Breakdown:</b></p>
          <ul style="margin-left:18px;list-style:disc;">${creditSummary}</ul>
        </div>
      `,
      icon: isDuplicate ? 'warning' : 'question',
      showCancelButton: true,
      confirmButtonText: isDuplicate ? 'Yes, Push Duplicate Anyway' : 'Push Now',
      confirmButtonColor: isDuplicate ? '#d97706' : 'var(--primary)',
    });
    if (!confirm.isConfirmed) return;

    setPushing(true);
    try {
      const res = await api.post('/tally/push', {
        startDate,
        endDate: startDate,
        college: selectedCollege,
        cashOnly: true,
        splitByFeeHead,
        force: isDuplicate,
        tallyUrl,
        tallyCompany: currentMapping.tallyCompany,
        cashLedger: currentMapping.cashLedger,
        incomeLedger: currentMapping.incomeLedger,
      });
      loadLogs();
      loadPreview();
      Swal.fire('Success!', res.data.message || 'Cash voucher created in Tally!', 'success');
    } catch (error) {
      loadLogs();
      Swal.fire({
        icon: 'error',
        title: 'Push Failed',
        text: error.response?.data?.message || 'Could not create voucher in Tally.',
      });
    } finally {
      setPushing(false);
    }
  };

  const tabs = [
    { id: 'push', label: 'Push Daily Cash', icon: Wallet },
    { id: 'setup', label: 'College → Tally Setup', icon: Settings2 },
    { id: 'history', label: 'Sync History', icon: History },
  ];

  return (
    <div className="flex min-h-screen font-sans" style={{ backgroundColor: 'var(--background)', color: 'var(--text-primary)' }}>
      <Sidebar />
      <main className="flex-1 p-4 md:p-8 overflow-x-hidden">
        {/* Header */}
        <header className="mb-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2.5">
              <ArrowLeftRight className="w-7 h-7 text-blue-600" />
              Tally Integration
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              Step 1: Map each College to its Tally Company and push daily Cash collection directly into TallyPrime.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleFetchFromTally()}
            disabled={fetchingMasters}
            className="flex items-center gap-2 bg-gray-900 hover:bg-gray-800 text-white px-4 py-2 rounded-lg text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-50 self-start md:self-auto"
          >
            <RefreshCw className={`w-4 h-4 ${fetchingMasters ? 'animate-spin' : ''}`} />
            {fetchingMasters ? 'Connecting...' : 'Test & Fetch from Tally'}
          </button>
        </header>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-gray-200 mb-6 pb-2">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: PUSH DAILY CASH */}
        {activeTab === 'push' && (
          <div className="space-y-6 max-w-4xl">
            {/* Filters */}
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Collection Date</label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">College</label>
                  <select
                    value={selectedCollege}
                    onChange={(e) => setSelectedCollege(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                  >
                    {colleges.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <button
                    type="button"
                    onClick={loadPreview}
                    disabled={loadingPreview}
                    className="w-full flex items-center justify-center gap-2 bg-gray-100 hover:bg-gray-200 text-gray-800 px-4 py-2 rounded-lg text-sm font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-4 h-4 ${loadingPreview ? 'animate-spin' : ''}`} />
                    Refresh Amount
                  </button>
                </div>
              </div>
            </div>

            {/* Warning if college is not mapped yet */}
            {selectedCollege && !currentMapping?.tallyCompany && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <TriangleAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-sm text-amber-900">
                    <p className="font-bold">"{selectedCollege}" is not mapped to a Tally Company yet.</p>
                    <p className="text-xs mt-0.5">Go to <strong>College → Tally Setup</strong> to link it to a Tally Company (e.g., Campo 1).</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('setup')}
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold shrink-0 cursor-pointer"
                >
                  Open Setup
                </button>
              </div>
            )}

            {/* Duplicate-Push Protection Banner */}
            {preview?.alreadyPushed && (
              <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex items-start gap-3">
                <TriangleAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-sm text-amber-900">
                  <p className="font-bold">Already Pushed to Tally</p>
                  <p className="text-xs mt-0.5">
                    {selectedCollege} for <strong>{startDate}</strong> was already pushed on{' '}
                    <strong>{new Date(preview.alreadyPushed.pushedAt).toLocaleString('en-IN')}</strong> by{' '}
                    <strong>{preview.alreadyPushed.pushedByName}</strong> (Amount:{' '}
                    <strong>{formatCurrency(preview.alreadyPushed.totalAmount)}</strong>).
                  </p>
                </div>
              </div>
            )}

            {/* Unmapped Fee Heads Warning */}
            {splitByFeeHead && preview?.unmappedFeeHeads?.length > 0 && (
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-blue-900">
                  <p className="font-bold">Fee Head Ledgers Notice</p>
                  <p className="mt-0.5">
                    Using Fee Head names directly for: <strong>{preview.unmappedFeeHeads.join(', ')}</strong>. Make sure these ledgers exist in Tally (or map/create them in Setup).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('setup')}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shrink-0 cursor-pointer"
                >
                  Map / Create in Setup
                </button>
              </div>
            )}

            {/* Cash Summary & Push Card */}
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 space-y-5">
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <span className="text-sm font-bold text-gray-800">Voucher Summary</span>
                <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={splitByFeeHead}
                    onChange={(e) => setSplitByFeeHead(e.target.checked)}
                    className="w-4 h-4 text-blue-600 rounded"
                  />
                  Split Credit by Fee Head
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-gray-50 rounded-lg p-4 border border-gray-100">
                  <div className="text-xs font-bold text-gray-500 uppercase flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-blue-600" />
                    Mapped Tally Company
                  </div>
                  <div className="text-lg font-bold text-gray-900 mt-1.5">
                    {currentMapping?.tallyCompany || <span className="text-amber-600 text-sm">Not Mapped</span>}
                  </div>
                </div>

                <div className="bg-emerald-50 rounded-lg p-4 border border-emerald-100">
                  <div className="text-xs font-bold text-emerald-700 uppercase flex items-center gap-1.5">
                    <Wallet className="w-4 h-4" />
                    Day&apos;s Cash Collection
                  </div>
                  <div className="text-2xl font-bold text-emerald-800 mt-1">
                    {loadingPreview ? '...' : formatCurrency(preview?.summary?.cashTotal)}
                  </div>
                  <div className="text-xs text-emerald-700 mt-0.5">
                    {preview?.summary?.transactionCount || 0} cash transaction(s)
                  </div>
                </div>

                <div className="bg-blue-50 rounded-lg p-4 border border-blue-100">
                  <div className="text-xs font-bold text-blue-700 uppercase">Voucher Entry</div>
                  <div className="text-xs text-blue-900 mt-2 space-y-1">
                    <div><strong>Dr:</strong> {currentMapping?.cashLedger || 'Cash'}</div>
                    <div className="pt-1 border-t border-blue-200/60">
                      <strong>Cr:</strong>
                      {preview?.vouchers?.[0]?.creditEntries?.length ? (
                        <ul className="mt-1 space-y-0.5">
                          {preview.vouchers[0].creditEntries.map((c, i) => (
                            <li key={i} className="flex justify-between gap-2">
                              <span className="truncate">{c.ledgerName}</span>
                              <span className="font-mono font-semibold">{formatCurrency(c.amount)}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span> {currentMapping?.incomeLedger || 'Fee Collection'}</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={handlePushCashToTally}
                  disabled={pushing || loadingPreview || !preview?.vouchers?.length}
                  className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-6 py-2.5 rounded-lg text-sm font-semibold shadow-sm cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  {pushing ? 'Pushing to Tally...' : 'Push Cash Voucher to Tally'}
                </button>

                <button
                  type="button"
                  onClick={() => setShowXml((p) => !p)}
                  className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 hover:text-gray-900 border border-gray-300 px-3 py-2 rounded-lg cursor-pointer"
                >
                  <Code2 className="w-4 h-4" />
                  {showXml ? 'Hide XML' : 'View XML'}
                </button>
              </div>

              {showXml && preview?.xml && (
                <pre className="bg-gray-900 text-gray-100 rounded-lg p-4 text-xs font-mono overflow-x-auto max-h-72 whitespace-pre-wrap">
                  {preview.xml}
                </pre>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: COLLEGE -> TALLY SETUP */}
        {activeTab === 'setup' && (
          <form onSubmit={handleSaveSetup} className="space-y-6 max-w-5xl">
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-blue-900">Tally Connection (Port 9000)</h2>
                <p className="text-xs text-blue-700 mt-0.5">
                  {tallyStatus
                    ? tallyStatus.text
                    : 'Open your company in TallyPrime (e.g., Campo 1), then click Fetch to load companies and ledgers.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={tallyUrl}
                  onChange={(e) => setTallyUrl(e.target.value)}
                  placeholder="http://localhost:9000"
                  className="bg-white border border-blue-300 rounded-lg px-3 py-1.5 text-xs font-mono w-48 outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleFetchFromTally()}
                  disabled={fetchingMasters}
                  className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${fetchingMasters ? 'animate-spin' : ''}`} />
                  Fetch from Tally
                </button>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-gray-200">
                <h2 className="text-base font-bold text-gray-800">Map Colleges to Tally Companies &amp; Ledgers</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Each college maps to its own Tally Company. If &quot;Fee Collection&quot; doesn&apos;t exist in Tally yet, click <strong>+ Create</strong> to create it automatically under <em>Indirect Incomes</em>.
                </p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-gray-50 text-xs font-bold text-gray-500 uppercase border-b border-gray-200">
                      <th className="py-3 px-4">College (Fee App)</th>
                      <th className="py-3 px-4">Tally Company</th>
                      <th className="py-3 px-4">Cash Ledger (Debit)</th>
                      <th className="py-3 px-4">Income Ledger (Credit)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {collegeMappings.map((row, idx) => {
                      const companyLedgers = tallyLedgersByCompany[row.tallyCompany] || [];
                      return (
                        <tr key={row.college} className="hover:bg-gray-50">
                          <td className="py-3 px-4 font-semibold text-gray-800">{row.college}</td>
                          <td className="py-3 px-4">
                            {tallyCompanies.length > 0 ? (
                              <select
                                value={row.tallyCompany}
                                onChange={(e) => {
                                  const comp = e.target.value;
                                  const next = [...collegeMappings];
                                  next[idx] = { ...next[idx], tallyCompany: comp };
                                  setCollegeMappings(next);
                                  if (comp) handleFetchFromTally(comp);
                                }}
                                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm bg-white outline-none focus:ring-2 focus:ring-blue-500"
                              >
                                <option value="">-- Select Tally Company --</option>
                                {row.tallyCompany && !tallyCompanies.includes(row.tallyCompany) && (
                                  <option value={row.tallyCompany}>{row.tallyCompany}</option>
                                )}
                                {tallyCompanies.map((c) => (
                                  <option key={c} value={c}>{c}</option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                value={row.tallyCompany}
                                onChange={(e) => {
                                  const next = [...collegeMappings];
                                  next[idx] = { ...next[idx], tallyCompany: e.target.value };
                                  setCollegeMappings(next);
                                }}
                                placeholder="e.g. Campo 1"
                                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                              />
                            )}
                          </td>
                          <td className="py-3 px-4">
                            {companyLedgers.length > 0 ? (
                              <select
                                value={row.cashLedger}
                                onChange={(e) => {
                                  const next = [...collegeMappings];
                                  next[idx] = { ...next[idx], cashLedger: e.target.value };
                                  setCollegeMappings(next);
                                }}
                                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm bg-white outline-none focus:ring-2 focus:ring-blue-500"
                              >
                                {!companyLedgers.some((l) => l.name === row.cashLedger) && row.cashLedger && (
                                  <option value={row.cashLedger}>{row.cashLedger}</option>
                                )}
                                {companyLedgers.map((l) => (
                                  <option key={l.name} value={l.name}>
                                    {l.name}{l.parent ? ` (${l.parent})` : ''}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                value={row.cashLedger}
                                onChange={(e) => {
                                  const next = [...collegeMappings];
                                  next[idx] = { ...next[idx], cashLedger: e.target.value };
                                  setCollegeMappings(next);
                                }}
                                className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                              />
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2">
                              {companyLedgers.length > 0 ? (
                                <select
                                  value={row.incomeLedger}
                                  onChange={(e) => {
                                    const next = [...collegeMappings];
                                    next[idx] = { ...next[idx], incomeLedger: e.target.value };
                                    setCollegeMappings(next);
                                  }}
                                  className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm bg-white outline-none focus:ring-2 focus:ring-blue-500"
                                >
                                  {!companyLedgers.some((l) => l.name === row.incomeLedger) && row.incomeLedger && (
                                    <option value={row.incomeLedger}>{row.incomeLedger} (Not in Tally yet)</option>
                                  )}
                                  {companyLedgers.map((l) => (
                                    <option key={l.name} value={l.name}>
                                      {l.name}{l.parent ? ` (${l.parent})` : ''}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  type="text"
                                  value={row.incomeLedger}
                                  onChange={(e) => {
                                    const next = [...collegeMappings];
                                    next[idx] = { ...next[idx], incomeLedger: e.target.value };
                                    setCollegeMappings(next);
                                  }}
                                  className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                                />
                              )}
                              <button
                                type="button"
                                onClick={() => handleCreateIncomeLedger(row)}
                                disabled={creatingLedgerFor === row.college || !row.tallyCompany}
                                title="Create this ledger in Tally under Indirect Incomes"
                                className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shrink-0 cursor-pointer disabled:opacity-50"
                              >
                                <PlusCircle className="w-3.5 h-3.5" />
                                {creatingLedgerFor === row.college ? '...' : 'Create'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Fee Heads -> Tally Income Ledgers */}
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-base font-bold text-gray-800">Fee Heads → Tally Income Ledgers (Credit)</h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Used when <strong>Split Credit by Fee Head</strong> is enabled. Leave blank to use the Fee Head name as the Tally Ledger name, or click <strong>+ Create</strong> to create it in Tally.
                  </p>
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={splitByFeeHead}
                    onChange={(e) => setSplitByFeeHead(e.target.checked)}
                    className="w-4 h-4 text-blue-600 rounded"
                  />
                  Split by Fee Head
                </label>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {feeHeadLedgers.map((item, idx) => (
                  <div key={item.feeHeadId} className="flex items-center gap-2 bg-gray-50 p-2.5 rounded-lg">
                    <span className="text-xs font-semibold text-gray-700 w-36 truncate" title={item.feeHeadName}>
                      {item.feeHeadName}
                    </span>
                    <input
                      type="text"
                      value={item.tallyLedgerName}
                      onChange={(e) => {
                        const next = [...feeHeadLedgers];
                        next[idx] = { ...next[idx], tallyLedgerName: e.target.value };
                        setFeeHeadLedgers(next);
                      }}
                      placeholder={item.feeHeadName}
                      className="flex-1 bg-white border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleCreateFeeHeadLedger(item)}
                      disabled={creatingLedgerFor === `fh:${item.feeHeadId}`}
                      title="Create this ledger in Tally under Indirect Incomes"
                      className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      {creatingLedgerFor === `fh:${item.feeHeadId}` ? '...' : 'Create'}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingConfig}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-6 py-2.5 rounded-lg text-sm font-semibold shadow-sm cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {savingConfig ? 'Saving...' : 'Save Setup'}
              </button>
            </div>
          </form>
        )}

        {/* TAB 3: SYNC HISTORY */}
        {activeTab === 'history' && (
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden max-w-5xl">
            <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
              <h2 className="text-sm font-bold text-gray-800">Recent Tally Sync History</h2>
              <button
                type="button"
                onClick={loadLogs}
                className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
              >
                Refresh
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-gray-50 text-xs font-bold text-gray-500 uppercase border-b border-gray-200">
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">College</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4">Synced By</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {logs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-gray-500">
                        No Tally sync history yet.
                      </td>
                    </tr>
                  ) : (
                    logs.map((log) => (
                      <tr key={log._id} className="hover:bg-gray-50">
                        <td className="py-3 px-4 text-xs text-gray-600 whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString('en-IN')}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">{log.startDate}</td>
                        <td className="py-3 px-4 text-xs">{log.college}</td>
                        <td className="py-3 px-4 text-right font-semibold">{formatCurrency(log.totalAmount)}</td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          <span className="font-medium text-gray-800">
                            {log.createdByName || log.createdBy || '—'}
                          </span>
                          {log.createdByName && log.createdBy && (
                            <span className="text-gray-400 ml-1">({log.createdBy})</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded text-xs font-semibold ${
                              log.status === 'pushed' || log.status === 'exported'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {log.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs text-gray-600 max-w-md truncate" title={log.message}>
                          {log.message}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

export default TallyIntegration;
