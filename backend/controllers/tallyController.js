const axios = require('axios');
const TallyConfig = require('../models/TallyConfig');
const TallySyncLog = require('../models/TallySyncLog');
const Transaction = require('../models/Transaction');
const FeeHead = require('../models/FeeHead');
const PaymentConfig = require('../models/PaymentConfig');
const collegeScope = require('../utils/collegeScope');
const { buildCollectionDateMatch } = require('../utils/reportDateFilter');

const STANDARD_PAYMENT_MODES = [
  'Cash',
  'UPI',
  'Bank',
  'Cheque',
  'DD',
  'Card',
  'Net Banking',
  'Payment Gateway',
];

const escapeXml = (str) => {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
};

const decodeXmlEntities = (str) => {
  if (!str) return '';
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .trim();
};

const postTallyXml = async (tallyUrl, xmlBody) => {
  const response = await axios.post(tallyUrl, xmlBody, {
    headers: { 'Content-Type': 'text/xml; charset=utf-8' },
    timeout: 8000,
    responseType: 'text',
  });
  return typeof response.data === 'string' ? response.data : String(response.data || '');
};

const parseTallyCompanies = (xmlText) => {
  const companies = [];
  const seen = new Set();
  const blockRegex = /<COMPANY\b([^>]*)>([\s\S]*?)<\/COMPANY>/gi;
  let match;
  while ((match = blockRegex.exec(xmlText)) !== null) {
    const attrs = match[1] || '';
    const inner = match[2] || '';
    const attrNameMatch = attrs.match(/\bNAME="([^"]*)"/i);
    const tagNameMatch = inner.match(/<NAME\b[^>]*>([\s\S]*?)<\/NAME>/i);
    const name = decodeXmlEntities((attrNameMatch && attrNameMatch[1]) || (tagNameMatch && tagNameMatch[1]) || '');
    if (name && !seen.has(name)) {
      seen.add(name);
      companies.push(name);
    }
  }
  return companies;
};

const parseTallyLedgers = (xmlText) => {
  const ledgers = [];
  const seen = new Set();
  const blockRegex = /<LEDGER\b([^>]*)>([\s\S]*?)<\/LEDGER>/gi;
  let match;
  while ((match = blockRegex.exec(xmlText)) !== null) {
    const attrs = match[1] || '';
    const inner = match[2] || '';
    const attrNameMatch = attrs.match(/\bNAME="([^"]*)"/i);
    const tagNameMatch = inner.match(/<NAME\b[^>]*>([\s\S]*?)<\/NAME>/i);
    const parentMatch = inner.match(/<PARENT\b[^>]*>([\s\S]*?)<\/PARENT>/i);
    const name = decodeXmlEntities((attrNameMatch && attrNameMatch[1]) || (tagNameMatch && tagNameMatch[1]) || '');
    const parent = decodeXmlEntities((parentMatch && parentMatch[1]) || '');
    if (name && !seen.has(name)) {
      seen.add(name);
      ledgers.push({ name, parent });
    }
  }
  return ledgers.sort((a, b) => a.name.localeCompare(b.name));
};

const formatIstDateKey = (dateVal) => {
  const d = new Date(dateVal || Date.now());
  // Convert to IST (+05:30)
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const toTallyDate = (yyyyMmDd) => String(yyyyMmDd).replace(/-/g, '');

const getOrCreateConfig = async () => {
  let config = await TallyConfig.findOne({ key: 'default' });
  if (!config) {
    config = await TallyConfig.create({ key: 'default' });
  }
  return config;
};

const resolveDebitLedger = (tx, config) => {
  // 1. Check specific PaymentConfig bank account mapping first
  if (tx.paymentConfigId && Array.isArray(config.paymentConfigLedgers)) {
    const match = config.paymentConfigLedgers.find(
      (p) => String(p.paymentConfigId) === String(tx.paymentConfigId) && p.tallyLedgerName?.trim()
    );
    if (match) {
      return { ledgerName: match.tallyLedgerName.trim(), mapped: true };
    }
  }

  // 2. Check paymentModeLedgers map
  const mode = tx.paymentMode || 'Cash';
  const modeMap = config.paymentModeLedgers;
  const mappedModeLedger = modeMap instanceof Map ? modeMap.get(mode) : modeMap?.[mode];
  if (mappedModeLedger && mappedModeLedger.trim()) {
    return { ledgerName: mappedModeLedger.trim(), mapped: true };
  }

  // 3. Fallback defaults
  if (mode === 'Cash' || mode === 'None') {
    return { ledgerName: config.defaultCashLedger || 'Cash', mapped: false };
  }
  return { ledgerName: config.defaultBankLedger || 'Bank Account', mapped: false };
};

const resolveCreditLedger = (tx, config) => {
  const headId = tx.feeHead?._id ? String(tx.feeHead._id) : (tx.feeHead ? String(tx.feeHead) : null);
  const headName = tx.feeHead?.name || 'General Fee';

  if (headId && Array.isArray(config.feeHeadLedgers)) {
    const match = config.feeHeadLedgers.find(
      (f) => String(f.feeHeadId) === headId && f.tallyLedgerName?.trim()
    );
    if (match) {
      return { ledgerName: match.tallyLedgerName.trim(), feeHeadName: headName, mapped: true };
    }
  }

  return { ledgerName: headName, feeHeadName: headName, mapped: false };
};

const buildVouchersAndXml = ({ transactions, config, postingMode }) => {
  const unmappedFeeHeads = new Set();
  const unmappedPaymentModes = new Set();
  const vouchers = [];

  if (postingMode === 'receipt_wise') {
    // Group transactions by receiptNumber (or _id if no receiptNumber)
    const groups = new Map();
    for (const tx of transactions) {
      const key = tx.receiptNumber ? `R:${tx.receiptNumber}` : `T:${tx._id}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(tx);
    }

    for (const [, txList] of groups.entries()) {
      const first = txList[0];
      const dateKey = formatIstDateKey(first.paymentDate || first.createdAt);
      const debitInfo = resolveDebitLedger(first, config);
      if (!debitInfo.mapped) unmappedPaymentModes.add(first.paymentMode || 'Cash');

      const creditMap = new Map();
      let totalAmount = 0;

      for (const tx of txList) {
        const amt = Number(tx.amount) || 0;
        if (amt <= 0) continue;
        totalAmount += amt;
        const creditInfo = resolveCreditLedger(tx, config);
        if (!creditInfo.mapped) unmappedFeeHeads.add(creditInfo.feeHeadName);
        creditMap.set(creditInfo.ledgerName, (creditMap.get(creditInfo.ledgerName) || 0) + amt);
      }

      if (totalAmount <= 0) continue;

      const creditEntries = Array.from(creditMap.entries()).map(([ledgerName, amount]) => ({
        ledgerName,
        amount: Number(amount.toFixed(2)),
      }));

      const narrationParts = [
        first.studentName ? `Student: ${first.studentName}` : null,
        first.admissionNumber || first.studentId ? `ID: ${first.admissionNumber || first.studentId}` : null,
        first.receiptNumber ? `Receipt: ${first.receiptNumber}` : null,
        first.paymentMode ? `Mode: ${first.paymentMode}` : null,
        first.referenceNo ? `Ref: ${first.referenceNo}` : null,
      ].filter(Boolean);

      vouchers.push({
        date: dateKey,
        tallyDate: toTallyDate(dateKey),
        voucherType: config.voucherType || 'Receipt',
        voucherNumber: first.receiptNumber || '',
        debitLedger: debitInfo.ledgerName,
        totalAmount: Number(totalAmount.toFixed(2)),
        creditEntries,
        narration: config.autoIncludeNarration ? narrationParts.join(' | ') : '',
        transactionCount: txList.length,
      });
    }
  } else {
    // Consolidated Daily Summary: Group by (IST Date + Debit Ledger)
    const groups = new Map();
    for (const tx of transactions) {
      const amt = Number(tx.amount) || 0;
      if (amt <= 0) continue;

      const dateKey = formatIstDateKey(tx.paymentDate || tx.createdAt);
      const debitInfo = resolveDebitLedger(tx, config);
      if (!debitInfo.mapped) unmappedPaymentModes.add(tx.paymentMode || 'Cash');

      const groupKey = `${dateKey}__${debitInfo.ledgerName}`;
      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          date: dateKey,
          tallyDate: toTallyDate(dateKey),
          debitLedger: debitInfo.ledgerName,
          creditMap: new Map(),
          totalAmount: 0,
          transactionCount: 0,
          receiptNumbers: new Set(),
          modes: new Set(),
        });
      }

      const g = groups.get(groupKey);
      const creditInfo = resolveCreditLedger(tx, config);
      if (!creditInfo.mapped) unmappedFeeHeads.add(creditInfo.feeHeadName);

      g.creditMap.set(creditInfo.ledgerName, (g.creditMap.get(creditInfo.ledgerName) || 0) + amt);
      g.totalAmount += amt;
      g.transactionCount += 1;
      if (tx.receiptNumber) g.receiptNumbers.add(tx.receiptNumber);
      if (tx.paymentMode) g.modes.add(tx.paymentMode);
    }

    for (const g of groups.values()) {
      const creditEntries = Array.from(g.creditMap.entries()).map(([ledgerName, amount]) => ({
        ledgerName,
        amount: Number(amount.toFixed(2)),
      }));

      const narration = config.autoIncludeNarration
        ? `Daily Fee Collection (${g.date}) | Modes: ${Array.from(g.modes).join(', ')} | Receipts: ${g.receiptNumbers.size || g.transactionCount}`
        : '';

      vouchers.push({
        date: g.date,
        tallyDate: g.tallyDate,
        voucherType: config.voucherType || 'Receipt',
        voucherNumber: '',
        debitLedger: g.debitLedger,
        totalAmount: Number(g.totalAmount.toFixed(2)),
        creditEntries,
        narration,
        transactionCount: g.transactionCount,
      });
    }
  }

  vouchers.sort((a, b) => a.date.localeCompare(b.date));

  const companyName = config.companyName || 'Pydah Educational Academy';
  const voucherXmlBlocks = vouchers.map((v) => {
    const debitAmountStr = `-${v.totalAmount.toFixed(2)}`;
    const creditXml = v.creditEntries
      .map(
        (c) => `
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(c.ledgerName)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>${c.amount.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>`
      )
      .join('');

    return `
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="${escapeXml(v.voucherType)}" ACTION="Create">
          <DATE>${v.tallyDate}</DATE>
          <VOUCHERTYPENAME>${escapeXml(v.voucherType)}</VOUCHERTYPENAME>
          ${v.voucherNumber ? `<VOUCHERNUMBER>${escapeXml(v.voucherNumber)}</VOUCHERNUMBER>` : ''}
          <PARTYLEDGERNAME>${escapeXml(v.debitLedger)}</PARTYLEDGERNAME>
          ${v.narration ? `<NARRATION>${escapeXml(v.narration)}</NARRATION>` : ''}
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(v.debitLedger)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>${debitAmountStr}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>${creditXml}
        </VOUCHER>
      </TALLYMESSAGE>`;
  }).join('');

  const xml = `<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>${voucherXmlBlocks}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

  return {
    vouchers,
    xml,
    unmappedFeeHeads: Array.from(unmappedFeeHeads),
    unmappedPaymentModes: Array.from(unmappedPaymentModes),
  };
};

const fetchScopedDailyTransactions = async ({ user, startDate, endDate, college }) => {
  const query = {
    status: 'active',
    transactionType: 'DEBIT',
    paymentMode: { $ne: 'RTF' },
    $and: [
      {
        $or: [
          { proceedingId: { $exists: false } },
          { proceedingId: null },
        ],
      },
    ],
  };

  const dateMatch = buildCollectionDateMatch(startDate, endDate);
  if (dateMatch.$or) {
    query.$and.push(dateMatch);
  }

  const scopedColleges = await collegeScope.getEffectiveCollegeNames(user, null);
  if (college && college !== 'All') {
    if (scopedColleges !== null && !scopedColleges.includes(college)) {
      return [];
    }
    query.college = college;
  } else if (scopedColleges !== null) {
    query.college = { $in: scopedColleges.length > 0 ? scopedColleges : ['__none__'] };
  }

  return Transaction.find(query)
    .populate('feeHead', 'name code')
    .sort({ paymentDate: 1, createdAt: 1 })
    .lean();
};

// @desc    Get Tally config, FeeHeads, PaymentConfigs, and available colleges
// @route   GET /api/tally/config
const getTallyConfig = async (req, res) => {
  try {
    const [config, feeHeads, paymentConfigs, scopedColleges] = await Promise.all([
      getOrCreateConfig(),
      FeeHead.find({ isActive: { $ne: false } }).select('name code').sort({ name: 1 }).lean(),
      PaymentConfig.find({ is_active: { $ne: false } }).select('account_name bank_name college course is_global').sort({ account_name: 1 }).lean(),
      collegeScope.getEffectiveCollegeNames(req.user, null),
    ]);

    let colleges = scopedColleges;
    if (colleges === null) {
      const txColleges = await Transaction.distinct('college', { college: { $nin: [null, '', 'undefined'] } });
      let sqlColleges = [];
      try {
        const sqlPool = require('../config/sqlDb');
        if (sqlPool?.isConfigured) {
          const [rows] = await sqlPool.query('SELECT DISTINCT college FROM students WHERE college IS NOT NULL AND college != ""');
          sqlColleges = rows.map((r) => r.college).filter(Boolean);
        }
      } catch (e) {
        // Ignore SQL fallback errors
      }
      colleges = [...new Set([...txColleges, ...sqlColleges])].filter(Boolean).sort();
    }

    res.json({
      config,
      feeHeads,
      paymentConfigs,
      standardPaymentModes: STANDARD_PAYMENT_MODES,
      colleges,
    });
  } catch (error) {
    console.error('Error fetching Tally config:', error);
    res.status(500).json({ message: 'Failed to load Tally configuration' });
  }
};

// @desc    Save Tally configuration & ledger mappings
// @route   PUT /api/tally/config
const updateTallyConfig = async (req, res) => {
  try {
    const config = await getOrCreateConfig();
    const {
      companyName,
      tallyUrl,
      voucherType,
      postingMode,
      defaultCashLedger,
      defaultBankLedger,
      paymentModeLedgers,
      paymentConfigLedgers,
      feeHeadLedgers,
      autoIncludeNarration,
      collegeMappings,
    } = req.body;

    if (companyName !== undefined) config.companyName = String(companyName).trim();
    if (tallyUrl !== undefined) config.tallyUrl = String(tallyUrl).trim();
    if (voucherType !== undefined) config.voucherType = String(voucherType).trim() || 'Receipt';
    if (postingMode === 'consolidated' || postingMode === 'receipt_wise') config.postingMode = postingMode;
    if (defaultCashLedger !== undefined) config.defaultCashLedger = String(defaultCashLedger).trim() || 'Cash';
    if (defaultBankLedger !== undefined) config.defaultBankLedger = String(defaultBankLedger).trim() || 'Bank Account';
    if (paymentModeLedgers && typeof paymentModeLedgers === 'object') {
      config.paymentModeLedgers = paymentModeLedgers;
    }
    if (Array.isArray(paymentConfigLedgers)) {
      config.paymentConfigLedgers = paymentConfigLedgers;
    }
    if (Array.isArray(feeHeadLedgers)) {
      config.feeHeadLedgers = feeHeadLedgers;
    }
    if (Array.isArray(collegeMappings)) {
      config.collegeMappings = collegeMappings;
    }
    if (typeof autoIncludeNarration === 'boolean') {
      config.autoIncludeNarration = autoIncludeNarration;
    }
    if (typeof req.body.splitByFeeHead === 'boolean') {
      config.splitByFeeHead = req.body.splitByFeeHead;
    }
    config.updatedBy = req.user?.username || req.user?.name || 'admin';

    await config.save();
    res.json({ message: 'Tally configuration saved', config });
  } catch (error) {
    console.error('Error updating Tally config:', error);
    res.status(500).json({ message: 'Failed to save Tally configuration' });
  }
};

const resolveCollegeMapping = (config, college) => {
  const mappings = Array.isArray(config.collegeMappings) ? config.collegeMappings : [];
  const found = college && college !== 'All'
    ? mappings.find((m) => m.college === college)
    : null;
  return {
    tallyCompany: (found?.tallyCompany || config.companyName || '').trim(),
    cashLedger: (found?.cashLedger || config.defaultCashLedger || 'Cash').trim(),
    incomeLedger: (found?.incomeLedger || 'Fee Collection').trim(),
  };
};

const findExistingPush = async ({ college, startDate, endDate }) => {
  return TallySyncLog.findOne({
    college,
    method: 'direct_push',
    status: 'pushed',
    startDate: { $lte: endDate },
    endDate: { $gte: startDate },
  })
    .sort({ createdAt: -1 })
    .lean();
};

const buildCashOnlyVouchersAndXml = ({ transactions, config, college, mapping, splitByFeeHead = true }) => {
  const cashTransactions = transactions.filter(
    (tx) => tx.paymentMode === 'Cash' || tx.paymentMode === 'None'
  );

  const unmappedFeeHeads = new Set();
  const byDate = new Map();

  for (const tx of cashTransactions) {
    const amt = Number(tx.amount) || 0;
    if (amt <= 0) continue;
    const dateKey = formatIstDateKey(tx.paymentDate || tx.createdAt);
    if (!byDate.has(dateKey)) {
      byDate.set(dateKey, {
        date: dateKey,
        tallyDate: toTallyDate(dateKey),
        totalAmount: 0,
        transactionCount: 0,
        receiptNumbers: new Set(),
        creditMap: new Map(),
      });
    }
    const g = byDate.get(dateKey);
    g.totalAmount += amt;
    g.transactionCount += 1;
    if (tx.receiptNumber) g.receiptNumbers.add(tx.receiptNumber);

    if (splitByFeeHead) {
      const creditInfo = resolveCreditLedger(tx, config);
      if (!creditInfo.mapped) unmappedFeeHeads.add(creditInfo.feeHeadName);
      g.creditMap.set(creditInfo.ledgerName, (g.creditMap.get(creditInfo.ledgerName) || 0) + amt);
    } else {
      g.creditMap.set(mapping.incomeLedger, (g.creditMap.get(mapping.incomeLedger) || 0) + amt);
    }
  }

  const vouchers = Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((g) => {
      const total = Number(g.totalAmount.toFixed(2));
      const collegeLabel = college && college !== 'All' ? ` | College: ${college}` : '';
      const narration = config.autoIncludeNarration
        ? `Daily Cash Fee Collection (${g.date})${collegeLabel} | Receipts: ${g.receiptNumbers.size || g.transactionCount}`
        : '';

      const creditEntries = Array.from(g.creditMap.entries()).map(([ledgerName, amount]) => ({
        ledgerName,
        amount: Number(amount.toFixed(2)),
      }));

      return {
        date: g.date,
        tallyDate: g.tallyDate,
        voucherType: config.voucherType || 'Receipt',
        voucherNumber: '',
        debitLedger: mapping.cashLedger,
        totalAmount: total,
        creditEntries,
        narration,
        transactionCount: g.transactionCount,
      };
    });

  const companyName = mapping.tallyCompany || config.companyName || 'Campo 1';
  const voucherXmlBlocks = vouchers.map((v) => {
    const creditXml = v.creditEntries
      .map(
        (c) => `
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(c.ledgerName)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>${c.amount.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>`
      )
      .join('');

    return `
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="${escapeXml(v.voucherType)}" ACTION="Create">
          <DATE>${v.tallyDate}</DATE>
          <VOUCHERTYPENAME>${escapeXml(v.voucherType)}</VOUCHERTYPENAME>
          <PARTYLEDGERNAME>${escapeXml(v.debitLedger)}</PARTYLEDGERNAME>
          ${v.narration ? `<NARRATION>${escapeXml(v.narration)}</NARRATION>` : ''}
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(v.debitLedger)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>-${v.totalAmount.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>${creditXml}
        </VOUCHER>
      </TALLYMESSAGE>`;
  }).join('');

  const xml = `<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>${voucherXmlBlocks}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

  return {
    vouchers,
    xml,
    cashTransactionCount: cashTransactions.length,
    unmappedFeeHeads: Array.from(unmappedFeeHeads),
    unmappedPaymentModes: [],
  };
};

// @desc    Preview daily collection vouchers & Tally XML
// @route   GET /api/tally/preview
const previewTallySync = async (req, res) => {
  try {
    const today = formatIstDateKey(new Date());
    const startDate = req.query.startDate || today;
    const endDate = req.query.endDate || startDate;
    const college = req.query.college || 'All';
    const cashOnly = req.query.cashOnly !== 'false';

    const config = await getOrCreateConfig();
    const postingMode = req.query.postingMode || config.postingMode || 'consolidated';
    const splitByFeeHead =
      req.query.splitByFeeHead !== undefined
        ? req.query.splitByFeeHead === 'true'
        : config.splitByFeeHead !== false;

    const dbMapping = resolveCollegeMapping(config, college);
    const mapping = {
      tallyCompany: (req.query.tallyCompany || dbMapping.tallyCompany || '').trim(),
      cashLedger: (req.query.cashLedger || dbMapping.cashLedger || 'Cash').trim(),
      incomeLedger: (req.query.incomeLedger || dbMapping.incomeLedger || 'Fee Collection').trim(),
    };

    const [transactions, existingPush] = await Promise.all([
      fetchScopedDailyTransactions({
        user: req.user,
        startDate,
        endDate,
        college,
      }),
      findExistingPush({ college, startDate, endDate }),
    ]);

    const result = cashOnly
      ? buildCashOnlyVouchersAndXml({ transactions, config, college, mapping, splitByFeeHead })
      : buildVouchersAndXml({ transactions, config, postingMode });

    let cashTotal = 0;
    let bankTotal = 0;
    for (const tx of transactions) {
      const amt = Number(tx.amount) || 0;
      if (tx.paymentMode === 'Cash' || tx.paymentMode === 'None') {
        cashTotal += amt;
      } else {
        bankTotal += amt;
      }
    }

    res.json({
      startDate,
      endDate,
      college,
      cashOnly,
      splitByFeeHead,
      postingMode,
      mapping,
      alreadyPushed: existingPush
        ? {
            pushedAt: existingPush.createdAt,
            pushedByName: existingPush.createdByName || existingPush.createdBy || 'Staff',
            totalAmount: existingPush.totalAmount,
            tallyCompany: existingPush.tallyCompany || '',
          }
        : null,
      summary: {
        totalCollection: Number((cashTotal + bankTotal).toFixed(2)),
        cashTotal: Number(cashTotal.toFixed(2)),
        bankTotal: Number(bankTotal.toFixed(2)),
        transactionCount: cashOnly ? result.cashTransactionCount : transactions.length,
        voucherCount: result.vouchers.length,
      },
      unmappedFeeHeads: result.unmappedFeeHeads,
      unmappedPaymentModes: result.unmappedPaymentModes,
      vouchers: result.vouchers,
      xml: result.xml,
    });
  } catch (error) {
    console.error('Error previewing Tally sync:', error);
    res.status(500).json({ message: 'Failed to generate Tally preview' });
  }
};

// @desc    Log & return Tally XML for download
// @route   POST /api/tally/export-xml
const exportTallyXml = async (req, res) => {
  try {
    const today = formatIstDateKey(new Date());
    const startDate = req.body.startDate || today;
    const endDate = req.body.endDate || startDate;
    const college = req.body.college || 'All';

    const config = await getOrCreateConfig();
    const postingMode = req.body.postingMode || config.postingMode || 'consolidated';

    const transactions = await fetchScopedDailyTransactions({
      user: req.user,
      startDate,
      endDate,
      college,
    });

    const { vouchers, xml } = buildVouchersAndXml({ transactions, config, postingMode });
    const totalAmount = vouchers.reduce((sum, v) => sum + v.totalAmount, 0);

    await TallySyncLog.create({
      startDate,
      endDate,
      college,
      postingMode,
      method: 'xml_download',
      voucherCount: vouchers.length,
      transactionCount: transactions.length,
      totalAmount: Number(totalAmount.toFixed(2)),
      status: 'exported',
      message: `Exported ${vouchers.length} voucher(s) as Tally XML`,
      createdBy: req.user?.username,
      createdByName: req.user?.name,
    });

    res.json({
      filename: `tally-vouchers-${startDate}${endDate !== startDate ? `_to_${endDate}` : ''}.xml`,
      voucherCount: vouchers.length,
      totalAmount: Number(totalAmount.toFixed(2)),
      xml,
    });
  } catch (error) {
    console.error('Error exporting Tally XML:', error);
    res.status(500).json({ message: 'Failed to export Tally XML' });
  }
};

// @desc    Push vouchers directly to Tally HTTP XML Server
// @route   POST /api/tally/push
const pushToTally = async (req, res) => {
  const today = formatIstDateKey(new Date());
  const startDate = req.body.startDate || today;
  const endDate = req.body.endDate || startDate;
  const college = req.body.college || 'All';
  const cashOnly = req.body.cashOnly !== false;

  try {
    const config = await getOrCreateConfig();
    const postingMode = req.body.postingMode || config.postingMode || 'consolidated';
    const targetUrl = (req.body.tallyUrl || config.tallyUrl || 'http://localhost:9000').trim();
    const dbMapping = resolveCollegeMapping(config, college);
    const mapping = {
      tallyCompany: (req.body.tallyCompany || dbMapping.tallyCompany || '').trim(),
      cashLedger: (req.body.cashLedger || dbMapping.cashLedger || 'Cash').trim(),
      incomeLedger: (req.body.incomeLedger || dbMapping.incomeLedger || 'Fee Collection').trim(),
    };

    if (!mapping.tallyCompany) {
      return res.status(400).json({
        success: false,
        message: `No Tally Company mapped for "${college}". Please map it in College Mapping & Setup first.`,
      });
    }

    const forcePush = req.body.force === true;
    const existingPush = await findExistingPush({ college, startDate, endDate });
    if (existingPush && !forcePush) {
      return res.status(409).json({
        success: false,
        code: 'ALREADY_PUSHED',
        message: `${college} for ${startDate} was already pushed to Tally on ${new Date(existingPush.createdAt).toLocaleString('en-IN')} (${existingPush.totalAmount}).`,
        existingSync: existingPush,
      });
    }

    const splitByFeeHead =
      typeof req.body.splitByFeeHead === 'boolean'
        ? req.body.splitByFeeHead
        : config.splitByFeeHead !== false;

    const transactions = await fetchScopedDailyTransactions({
      user: req.user,
      startDate,
      endDate,
      college,
    });

    const result = cashOnly
      ? buildCashOnlyVouchersAndXml({ transactions, config, college, mapping, splitByFeeHead })
      : buildVouchersAndXml({ transactions, config, postingMode });

    const { vouchers, xml } = result;
    if (vouchers.length === 0) {
      return res.status(400).json({
        success: false,
        message: cashOnly
          ? 'No active Cash collection transactions found for the selected college and date.'
          : 'No active fee collection transactions found for the selected date range.',
      });
    }

    const totalAmount = Number(vouchers.reduce((sum, v) => sum + v.totalAmount, 0).toFixed(2));

    // Auto-create any missing Credit (Income) Ledgers in Tally under Indirect Incomes
    const ensureMissingLedgers = async () => {
      const listLedgersXml = `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>List of Ledgers</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        <SVCURRENTCOMPANY>${escapeXml(mapping.tallyCompany)}</SVCURRENTCOMPANY>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="List of Ledgers" ISMODIFY="No">
            <TYPE>Ledger</TYPE>
            <FETCH>NAME</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
      const existingRaw = await postTallyXml(targetUrl, listLedgersXml);
      const existingSet = new Set(parseTallyLedgers(existingRaw).map((l) => l.name.toLowerCase()));

      const requiredCreditLedgers = [
        ...new Set(vouchers.flatMap((v) => v.creditEntries.map((c) => c.ledgerName))),
      ].filter((name) => name && !existingSet.has(name.toLowerCase()));

      if (requiredCreditLedgers.length === 0) return;

      const ledgerMessages = requiredCreditLedgers
        .map(
          (name) => `
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escapeXml(name)}" ACTION="Create">
            <NAME>${escapeXml(name)}</NAME>
            <PARENT>Indirect Incomes</PARENT>
          </LEDGER>
        </TALLYMESSAGE>`
        )
        .join('');

      const createXml = `<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(mapping.tallyCompany)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>${ledgerMessages}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

      await postTallyXml(targetUrl, createXml);
    };

    let tallyResponseText = '';
    try {
      await ensureMissingLedgers();
      const response = await axios.post(targetUrl, xml, {
        headers: { 'Content-Type': 'text/xml; charset=utf-8' },
        timeout: 10000,
      });
      tallyResponseText = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
    } catch (netErr) {
      const errMsg = netErr.code === 'ECONNREFUSED'
        ? `Could not connect to Tally at ${targetUrl}. Ensure TallyPrime is open with XML/ODBC Server enabled on port 9000 (or use "Download Tally XML" to import manually).`
        : `Failed to reach Tally at ${targetUrl}: ${netErr.message}`;

      await TallySyncLog.create({
        startDate,
        endDate,
        college,
        tallyCompany: mapping.tallyCompany,
        postingMode,
        method: 'direct_push',
        voucherCount: vouchers.length,
        transactionCount: transactions.length,
        totalAmount,
        status: 'failed',
        message: errMsg,
        createdBy: req.user?.username,
        createdByName: req.user?.name,
      });

      return res.status(502).json({
        success: false,
        message: errMsg,
      });
    }

    const createdMatch = tallyResponseText.match(/<CREATED>(\d+)<\/CREATED>/i);
    const errorsMatch = tallyResponseText.match(/<ERRORS>(\d+)<\/ERRORS>/i);
    const lineErrMatch = tallyResponseText.match(/<LINEERROR>([\s\S]*?)<\/LINEERROR>/i);

    const createdCount = createdMatch ? Number(createdMatch[1]) : 0;
    const errorCount = errorsMatch ? Number(errorsMatch[1]) : 0;
    const lineError = lineErrMatch ? decodeXmlEntities(lineErrMatch[1]) : '';

    const isSuccess = errorCount === 0 && !lineError;
    const statusMsg = isSuccess
      ? `Tally accepted ${createdCount || vouchers.length} voucher(s) successfully.`
      : `Tally reported ${errorCount || 1} error(s): ${lineError || 'Check ledger/company names in Tally.'}`;

    await TallySyncLog.create({
      startDate,
      endDate,
      college,
      tallyCompany: mapping.tallyCompany,
      postingMode,
      method: 'direct_push',
      voucherCount: vouchers.length,
      transactionCount: transactions.length,
      totalAmount,
      status: isSuccess ? 'pushed' : 'failed',
      message: statusMsg,
      createdBy: req.user?.username,
      createdByName: req.user?.name,
    });

    res.status(isSuccess ? 200 : 400).json({
      success: isSuccess,
      message: statusMsg,
      createdCount,
      errorCount,
      rawResponse: tallyResponseText,
    });
  } catch (error) {
    console.error('Error pushing to Tally:', error);
    res.status(500).json({ message: 'Unexpected error while pushing to Tally' });
  }
};

// @desc    Get recent Tally sync logs
// @route   GET /api/tally/logs
const getTallyLogs = async (req, res) => {
  try {
    const logs = await TallySyncLog.find({}).sort({ createdAt: -1 }).limit(50).lean();
    res.json(logs);
  } catch (error) {
    console.error('Error fetching Tally logs:', error);
    res.status(500).json({ message: 'Failed to load sync logs' });
  }
};

// @desc    Fetch open Companies and Ledgers live from Tally HTTP XML Server
// @route   POST /api/tally/masters
const fetchTallyMasters = async (req, res) => {
  try {
    const config = await getOrCreateConfig();
    const targetUrl = (req.body?.tallyUrl || config.tallyUrl || 'http://localhost:9000').trim();
    const requestedCompany = req.body?.companyName !== undefined ? String(req.body.companyName).trim() : '';

    const companiesXml = `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>List of Companies</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="List of Companies" ISMODIFY="No">
            <TYPE>Company</TYPE>
            <FETCH>NAME</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;

    let companiesRaw = '';
    try {
      companiesRaw = await postTallyXml(targetUrl, companiesXml);
    } catch (netErr) {
      const errMsg = netErr.code === 'ECONNREFUSED'
        ? `Could not connect to Tally at ${targetUrl}. Make sure TallyPrime is running with Client/Server set to Server on port 9000.`
        : `Failed to reach Tally at ${targetUrl}: ${netErr.message}`;
      return res.status(502).json({ connected: false, message: errMsg });
    }

    const companies = parseTallyCompanies(companiesRaw);
    if (companies.length === 0) {
      return res.json({
        connected: true,
        companies: [],
        selectedCompany: '',
        ledgers: [],
        message: 'Connected to Tally, but no Company is currently open. Please select/open a company (e.g., Campo 1) in TallyPrime first.',
      });
    }

    const selectedCompany =
      (requestedCompany && companies.includes(requestedCompany) ? requestedCompany : '') ||
      (config.companyName && companies.includes(config.companyName) ? config.companyName : '') ||
      companies[0];

    const ledgersXml = `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>List of Ledgers</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        <SVCURRENTCOMPANY>${escapeXml(selectedCompany)}</SVCURRENTCOMPANY>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="List of Ledgers" ISMODIFY="No">
            <TYPE>Ledger</TYPE>
            <FETCH>NAME, PARENT</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;

    const ledgersRaw = await postTallyXml(targetUrl, ledgersXml);
    const ledgers = parseTallyLedgers(ledgersRaw);

    res.json({
      connected: true,
      companies,
      selectedCompany,
      ledgers,
      message: `Fetched ${companies.length} open company(ies) and ${ledgers.length} ledger(s) from Tally.`,
    });
  } catch (error) {
    console.error('Error fetching Tally masters:', error);
    res.status(500).json({ connected: false, message: 'Unexpected error while fetching Tally masters' });
  }
};

// @desc    Create a Ledger in TallyPrime (e.g., Fee Collection under Indirect Incomes)
// @route   POST /api/tally/create-ledger
const createTallyLedger = async (req, res) => {
  try {
    const config = await getOrCreateConfig();
    const targetUrl = (req.body?.tallyUrl || config.tallyUrl || 'http://localhost:9000').trim();
    const companyName = String(req.body?.companyName || config.companyName || '').trim();
    const ledgerName = String(req.body?.ledgerName || 'Fee Collection').trim();
    const parentGroup = String(req.body?.parentGroup || 'Indirect Incomes').trim();

    if (!companyName || !ledgerName) {
      return res.status(400).json({ success: false, message: 'Company Name and Ledger Name are required.' });
    }

    const xml = `<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escapeXml(ledgerName)}" ACTION="Create">
            <NAME>${escapeXml(ledgerName)}</NAME>
            <PARENT>${escapeXml(parentGroup)}</PARENT>
          </LEDGER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

    const responseText = await postTallyXml(targetUrl, xml);
    const createdMatch = responseText.match(/<CREATED>(\d+)<\/CREATED>/i);
    const errorsMatch = responseText.match(/<ERRORS>(\d+)<\/ERRORS>/i);
    const lineErrMatch = responseText.match(/<LINEERROR>([\s\S]*?)<\/LINEERROR>/i);

    const errorCount = errorsMatch ? Number(errorsMatch[1]) : 0;
    const lineError = lineErrMatch ? decodeXmlEntities(lineErrMatch[1]) : '';
    const ok = errorCount === 0 && !lineError;

    res.status(ok ? 200 : 400).json({
      success: ok,
      createdCount: createdMatch ? Number(createdMatch[1]) : 0,
      message: ok
        ? `Ledger "${ledgerName}" created under "${parentGroup}" in "${companyName}".`
        : `Tally error: ${lineError || 'Could not create ledger.'}`,
    });
  } catch (error) {
    res.status(502).json({
      success: false,
      message: `Failed to reach Tally: ${error.message}`,
    });
  }
};

module.exports = {
  getTallyConfig,
  updateTallyConfig,
  previewTallySync,
  exportTallyXml,
  pushToTally,
  getTallyLogs,
  fetchTallyMasters,
  createTallyLedger,
};
