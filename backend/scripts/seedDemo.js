/**
 * Demo Database Seeder (MongoDB Only)
 * ---------------------------------------------------------------------------
 * Populates the Fee Management MongoDB (`MONGO_URI` from `.env.demo`) with
 * realistic, interconnected Indian institutional demo data across all major
 * modules: Auth/RBAC, Fee Master, Late Fees, Transport, Payment Accounts,
 * Settings, Student Fee Demands, Transactions, Receipt Sequences, Concessions,
 * Overall Concessions, Proceedings, Permissions, and Reminder Templates/Logs.
 *
 * SAFETY:
 *   - Strictly loads `backend/.env.demo` (or ENV_FILE if provided).
 *   - Never connects to MySQL, Hostel DB, Transport DB, or Employee DB.
 *   - Requires `DEMO_MODE=true` and verifies the target DB name is a demo DB.
 *   - Idempotent by default; pass `--reset` to wipe demo collections first.
 *
 * Usage:
 *   npm run seed:demo
 *   npm run seed:demo -- --reset
 */

const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

// Models
const Role = require('../models/Role');
const User = require('../models/User');
const ConcessionApprover = require('../models/ConcessionApprover');
const FeeHead = require('../models/FeeHead');
const FeeGroup = require('../models/FeeGroup');
const Setting = require('../models/Setting');
const PaymentConfig = require('../models/PaymentConfig');
const DefaultLateFeeConfig = require('../models/DefaultLateFeeConfig');
const ServiceLateFeeConfig = require('../models/ServiceLateFeeConfig');
const LateFeeConfig = require('../models/LateFeeConfig');
const TransportRoute = require('../models/TransportRoute');
const RouteStage = require('../models/RouteStage');
const FeeStructure = require('../models/FeeStructure');
const StudentFee = require('../models/StudentFee');
const ReceiptSequence = require('../models/ReceiptSequence');
const Transaction = require('../models/Transaction');
const ConcessionRequest = require('../models/ConcessionRequest');
const OverallConcessionRequest = require('../models/OverallConcessionRequest');
const Proceeding = require('../models/Proceeding');
const ProceedingStudent = require('../models/ProceedingStudent');
const Permission = require('../models/Permission');
const NotificationTemplate = require('../models/NotificationTemplate');
const ReminderConfig = require('../models/ReminderConfig');
const ScheduledReminder = require('../models/ScheduledReminder');
const SentReminderLog = require('../models/SentReminderLog');

// ---------------------------------------------------------------------------
// 1. Environment Loading & Safety Verification
// ---------------------------------------------------------------------------
function loadAndVerifyEnv() {
  const envFileName = process.env.ENV_FILE || '.env.demo';
  const envPath = path.resolve(__dirname, '..', envFileName);

  if (!fs.existsSync(envPath)) {
    console.error(`\n[ERROR] Demo environment file not found: ${envPath}`);
    console.error('Create it by copying `backend/.env.demo.example` to `backend/.env.demo` and configuring your demo MONGO_URI.\n');
    process.exit(1);
  }

  dotenv.config({ path: envPath, override: true });

  if (String(process.env.DEMO_MODE || '').toLowerCase() !== 'true') {
    console.error('\n[SAFETY ABORT] DEMO_MODE is not set to "true" in', envPath);
    console.error('Set DEMO_MODE=true in your .env.demo file to confirm this is a demo environment.\n');
    process.exit(1);
  }

  const mongoUri = (process.env.MONGO_URI || '').trim();
  if (!mongoUri) {
    console.error('\n[ERROR] MONGO_URI is missing in', envPath);
    process.exit(1);
  }

  if (!/^mongodb(\+srv)?:\/\//i.test(mongoUri)) {
    console.error('\n[ERROR] MONGO_URI must start with "mongodb://" or "mongodb+srv://". Check', envPath, 'for typos or duplicate "MONGO_URI=".\n');
    process.exit(1);
  }

  // Extract database name from MONGO_URI for safety check
  const match = mongoUri.match(/\/([^/?]+)(\?|$)/);
  const dbName = match ? match[1] : '';
  const allowNonDemoName = String(process.env.ALLOW_NON_DEMO_DB_NAME || '').toLowerCase() === 'true';

  if (/prod/i.test(dbName) && !allowNonDemoName) {
    console.error(`\n[SAFETY ABORT] Target database "${dbName}" looks like a production database. Aborting.\n`);
    process.exit(1);
  }

  if (!/(demo|test|dev|staging)/i.test(dbName) && !allowNonDemoName) {
    console.error(`\n[SAFETY ABORT] Target database "${dbName}" does not contain "demo", "test", "dev", or "staging".`);
    console.error('Rename your demo DB (e.g., pydah_fees_demo) or set ALLOW_NON_DEMO_DB_NAME=true in .env.demo.\n');
    process.exit(1);
  }

  return { mongoUri, dbName, envPath };
}

// ---------------------------------------------------------------------------
// 2. Date & Helper Utilities
// ---------------------------------------------------------------------------
const daysAgo = (days) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(11, 30, 0, 0);
  return d;
};

const daysFromNow = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(10, 0, 0, 0);
  return d;
};

async function upsertOne(Model, filter, doc) {
  return Model.findOneAndUpdate(
    filter,
    { $set: doc },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

// ---------------------------------------------------------------------------
// 3. Static Demo Master Data
// ---------------------------------------------------------------------------
const ALL_PERMISSIONS = [
  '/dashboard',
  '/students',
  '/fee-collection',
  '/fee-config',
  '/hostel-config',
  '/transport-config',
  '/bulk-fee-upload',
  '/concessions',
  '/overall-concessions',
  '/proceedings',
  '/reports',
  '/due-reports',
  '/permissions',
  '/academic-calendar',
  '/payment-config',
  '/reminders',
  '/transaction-dates',
  '/user-management',
  '/settings',
  'fee_collection_pay',
  'fee_collection_concession',
  'fee_collection_edit',
  'fee_collection_delete',
  'overall_concession_add',
  'overall_concession_view',
  'overall_concession_bulk',
  'overall_concession_requests_read',
  'overall_concession_requests_write',
  'proceedings_view',
  'proceedings_edit',
  'proceedings_verify',
  'proceedings_approve',
  'reports_daily_collection',
  'reports_cashier_summary',
  'reports_fee_head_summary',
  'reports_account_wise',
  'reports_settlement',
  'transaction_date_change'
];

const DEMO_STUDENTS = [
  // Pydah College of Engineering — B.Tech CSE (Year 2, Batch 2025)
  { admissionNumber: '25PCE101', pinNo: '25671A0501', studentName: 'Sai Kiran Reddy', college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'CSE', branchId: 1, batch: '2025', studentYear: 2, studType: 'CONV', caste: 'OC', mobile: '9848011101', email: 'saikiran.25pce101@demo.pydah.edu.in', hostel: false, transport: true, route: 'RT-001', stage: 'Bhanugudi', feeProfile: 'PAID_FULL' },
  { admissionNumber: '25PCE102', pinNo: '25671A0502', studentName: 'Lakshmi Prasanna Devi', college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'CSE', branchId: 1, batch: '2025', studentYear: 2, studType: 'CONV', caste: 'BC-B', mobile: '9848011102', email: 'lakshmi.25pce102@demo.pydah.edu.in', hostel: true, transport: false, feeProfile: 'PARTIAL_RTF' },
  { admissionNumber: '25PCE103', pinNo: '25671A0503', studentName: 'Harsha Vardhan Naidu', college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'CSE', branchId: 1, batch: '2025', studentYear: 2, studType: 'MANG', caste: 'OC', mobile: '9848011103', email: 'harsha.25pce103@demo.pydah.edu.in', hostel: true, transport: false, feeProfile: 'PAID_CONCESSION' },
  { admissionNumber: '25PCE104', pinNo: '25671A0504', studentName: 'Divya Sree Varma', college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'CSE', branchId: 1, batch: '2025', studentYear: 2, studType: 'CONV', caste: 'SC', mobile: '9848011104', email: 'divya.25pce104@demo.pydah.edu.in', hostel: false, transport: true, route: 'RT-002', stage: 'Samalkot Bus Stand', feeProfile: 'UNPAID_LATE' },
  { admissionNumber: '25PCE105', pinNo: '25671A0505', studentName: 'Karthikeya Sharma', college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'CSE', branchId: 1, batch: '2025', studentYear: 2, studType: 'SPOT', caste: 'OC', mobile: '9848011105', email: 'karthik.25pce105@demo.pydah.edu.in', hostel: false, transport: false, feeProfile: 'EXCESS_PAID' },

  // Pydah College of Engineering — B.Tech ECE (Year 3, Batch 2024)
  { admissionNumber: '24PCE201', pinNo: '24671A0401', studentName: 'Venkata Naga Durga', college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'ECE', branchId: 2, batch: '2024', studentYear: 3, studType: 'CONV', caste: 'BC-D', mobile: '9848022201', email: 'durga.24pce201@demo.pydah.edu.in', hostel: false, transport: true, route: 'RT-001', stage: 'Main Road', feeProfile: 'PARTIAL_RTF' },
  { admissionNumber: '24PCE202', pinNo: '24671A0402', studentName: 'Pranav Tej Chowdary', college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'ECE', branchId: 2, batch: '2024', studentYear: 3, studType: 'MANG', caste: 'OC', mobile: '9848022202', email: 'pranav.24pce202@demo.pydah.edu.in', hostel: true, transport: false, feeProfile: 'PAID_FULL' },
  { admissionNumber: '24PCE203', pinNo: '24671A0403', studentName: 'Ananya Sai Kumari', college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'ECE', branchId: 2, batch: '2024', studentYear: 3, studType: 'CONV', caste: 'ST', mobile: '9848022203', email: 'ananya.24pce203@demo.pydah.edu.in', hostel: true, transport: false, feeProfile: 'PARTIAL_RTF' },
  { admissionNumber: '24PCE204', pinNo: '24671A0404', studentName: 'Rohith Kumar Raju', college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'ECE', branchId: 2, batch: '2024', studentYear: 3, studType: 'CONV', caste: 'BC-A', mobile: '9848022204', email: 'rohith.24pce204@demo.pydah.edu.in', hostel: false, transport: true, route: 'RT-003', stage: 'Pithapuram Market', feeProfile: 'PARTIAL' },

  // Pydah College of Engineering — B.Tech MECH (Year 1, Batch 2026)
  { admissionNumber: '26PCE301', pinNo: '26671A0301', studentName: 'Chaitanya Krishna', college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'MECH', branchId: 3, batch: '2026', studentYear: 1, studType: 'CONV', caste: 'BC-B', mobile: '9848033301', email: 'chaitanya.26pce301@demo.pydah.edu.in', hostel: false, transport: true, route: 'RT-002', stage: 'Peddapuram', feeProfile: 'PAID_FULL' },
  { admissionNumber: '26PCE302', pinNo: '26671A0302', studentName: 'Sravani Mahalakshmi', college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'MECH', branchId: 3, batch: '2026', studentYear: 1, studType: 'MANG', caste: 'OC', mobile: '9848033302', email: 'sravani.26pce302@demo.pydah.edu.in', hostel: false, transport: false, feeProfile: 'UNPAID' },
  { admissionNumber: '26PCE303', pinNo: '26671A0303', studentName: 'Mahesh Babu Goud', college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'MECH', branchId: 3, batch: '2026', studentYear: 1, studType: 'CONV', caste: 'BC-B', mobile: '9848033303', email: 'mahesh.26pce303@demo.pydah.edu.in', hostel: true, transport: false, feeProfile: 'PARTIAL' },

  // Pydah College of Engineering — MBA (Year 1, Batch 2026)
  { admissionNumber: '26PCE401', pinNo: '26671E0001', studentName: 'Surya Teja Varma', college: 'Pydah College of Engineering', collegeId: 1, course: 'MBA', courseId: 2, branch: 'Finance & HR', branchId: 4, batch: '2026', studentYear: 1, studType: 'CONV', caste: 'OC', mobile: '9848044401', email: 'surya.26pce401@demo.pydah.edu.in', hostel: false, transport: true, route: 'RT-004', stage: 'Amalapuram Clock Tower', feeProfile: 'PAID_FULL' },
  { admissionNumber: '26PCE402', pinNo: '26671E0002', studentName: 'Keerthana Reddy', college: 'Pydah College of Engineering', collegeId: 1, course: 'MBA', courseId: 2, branch: 'Finance & HR', branchId: 4, batch: '2026', studentYear: 1, studType: 'MANG', caste: 'OC', mobile: '9848044402', email: 'keerthana.26pce402@demo.pydah.edu.in', hostel: false, transport: false, feeProfile: 'PARTIAL' },

  // Pydah Degree College — B.Sc MPCS & MSCS (Year 2, Batch 2025)
  { admissionNumber: '25PDC501', pinNo: '25081S0101', studentName: 'Niharika Sriya', college: 'Pydah Degree College', collegeId: 2, course: 'B.Sc', courseId: 3, branch: 'MPCS', branchId: 5, batch: '2025', studentYear: 2, studType: 'CONV', caste: 'BC-D', mobile: '9848055501', email: 'niharika.25pdc501@demo.pydah.edu.in', hostel: false, transport: true, route: 'RT-001', stage: 'Jagannaickpur', feeProfile: 'PAID_FULL' },
  { admissionNumber: '25PDC502', pinNo: '25081S0102', studentName: 'Tarun Sai Ganesh', college: 'Pydah Degree College', collegeId: 2, course: 'B.Sc', courseId: 3, branch: 'MPCS', branchId: 5, batch: '2025', studentYear: 2, studType: 'CONV', caste: 'SC', mobile: '9848055502', email: 'tarun.25pdc502@demo.pydah.edu.in', hostel: true, transport: false, feeProfile: 'PARTIAL_RTF' },
  { admissionNumber: '25PDC503', pinNo: '25081S0201', studentName: 'Bhavana Padmavathi', college: 'Pydah Degree College', collegeId: 2, course: 'B.Sc', courseId: 3, branch: 'MSCS', branchId: 6, batch: '2025', studentYear: 2, studType: 'MANG', caste: 'OC', mobile: '9848055503', email: 'bhavana.25pdc503@demo.pydah.edu.in', hostel: false, transport: false, feeProfile: 'PAID_CONCESSION' },
  { admissionNumber: '25PDC504', pinNo: '25081S0202', studentName: 'Vamsi Krishna Das', college: 'Pydah Degree College', collegeId: 2, course: 'B.Sc', courseId: 3, branch: 'MSCS', branchId: 6, batch: '2025', studentYear: 2, studType: 'CONV', caste: 'BC-A', mobile: '9848055504', email: 'vamsi.25pdc504@demo.pydah.edu.in', hostel: false, transport: true, route: 'RT-003', stage: 'Gollaprolu', feeProfile: 'UNPAID_LATE' },

  // Pydah Degree College — B.Com Computers (Year 1, Batch 2026)
  { admissionNumber: '26PDC601', pinNo: '26081C0101', studentName: 'Deepika Annapurna', college: 'Pydah Degree College', collegeId: 2, course: 'B.Com', courseId: 4, branch: 'Computers', branchId: 7, batch: '2026', studentYear: 1, studType: 'CONV', caste: 'OC', mobile: '9848066601', email: 'deepika.26pdc601@demo.pydah.edu.in', hostel: false, transport: false, feeProfile: 'PAID_FULL' },
  { admissionNumber: '26PDC602', pinNo: '26081C0102', studentName: 'Siddharth Rao', college: 'Pydah Degree College', collegeId: 2, course: 'B.Com', courseId: 4, branch: 'Computers', branchId: 7, batch: '2026', studentYear: 1, studType: 'MANG', caste: 'BC-B', mobile: '9848066602', email: 'siddharth.26pdc602@demo.pydah.edu.in', hostel: false, transport: true, route: 'RT-001', stage: 'Madhavapatnam', feeProfile: 'PARTIAL' }
];

// ---------------------------------------------------------------------------
// 4. Reset Helper (only when --reset is explicitly passed)
// ---------------------------------------------------------------------------
async function resetDemoCollections() {
  console.log('\n[RESET] Clearing existing demo collections...');
  const models = [
    SentReminderLog,
    ScheduledReminder,
    ReminderConfig,
    NotificationTemplate,
    Permission,
    ProceedingStudent,
    Proceeding,
    OverallConcessionRequest,
    ConcessionRequest,
    Transaction,
    ReceiptSequence,
    StudentFee,
    FeeStructure,
    RouteStage,
    TransportRoute,
    LateFeeConfig,
    ServiceLateFeeConfig,
    DefaultLateFeeConfig,
    PaymentConfig,
    Setting,
    FeeGroup,
    FeeHead,
    ConcessionApprover,
    User,
    Role
  ];

  for (const M of models) {
    const res = await M.deleteMany({});
    console.log(`  - Cleared ${M.modelName}: ${res.deletedCount} doc(s)`);
  }
}

// ---------------------------------------------------------------------------
// 5. Seeding Functions
// ---------------------------------------------------------------------------
async function seedRolesAndUsers() {
  console.log('\n[1/9] Seeding Roles & Demo Users...');

  const roleDefs = [
    {
      name: 'superadmin',
      description: 'Full unrestricted access across all campuses, colleges, and settings',
      permissions: ALL_PERMISSIONS
    },
    {
      name: 'admin',
      description: 'Campus/College administrator with full operational access',
      permissions: ALL_PERMISSIONS
    },
    {
      name: 'accountant',
      description: 'Accounts & Fee Manager: collections, structures, concessions, proceedings, and reports',
      permissions: [
        '/dashboard', '/students', '/fee-collection', '/fee-config',
        '/hostel-config', '/transport-config', '/bulk-fee-upload',
        '/concessions', '/overall-concessions', '/proceedings',
        '/reports', '/due-reports', '/academic-calendar', '/payment-config', '/reminders',
        'fee_collection_pay', 'fee_collection_concession', 'fee_collection_edit',
        'overall_concession_add', 'overall_concession_view', 'overall_concession_requests_read',
        'proceedings_view', 'proceedings_edit', 'proceedings_verify',
        'reports_daily_collection', 'reports_cashier_summary', 'reports_fee_head_summary', 'reports_account_wise', 'reports_settlement'
      ]
    },
    {
      name: 'cashier',
      description: 'Counter fee collector with daily collection report access',
      permissions: [
        '/dashboard', '/students', '/fee-collection', '/reports', '/due-reports',
        'fee_collection_pay', 'reports_daily_collection', 'reports_cashier_summary'
      ]
    },
    {
      name: 'concession_approver',
      description: 'Approving authority for fee concessions and proceedings',
      permissions: [
        '/dashboard', '/students', '/concessions', '/overall-concessions', '/proceedings', '/due-reports',
        'overall_concession_view', 'overall_concession_requests_read', 'overall_concession_requests_write',
        'proceedings_view', 'proceedings_approve'
      ]
    }
  ];

  const rolesMap = {};
  for (const r of roleDefs) {
    rolesMap[r.name] = await upsertOne(Role, { name: r.name }, r);
  }

  const salt = await bcrypt.genSalt(10);
  const demoPasswordHash = await bcrypt.hash('Demo@1234', salt);

  const userDefs = [
    {
      name: 'Raghavendra Rao (Demo Superadmin)',
      username: 'demo_superadmin',
      password: demoPasswordHash,
      role: 'superadmin',
      email: 'superadmin.demo@pydah.edu.in',
      mobile: '9848000001',
      permissions: rolesMap.superadmin.permissions,
      isActive: true,
      paymentAccess: { feeCollectionDisabled: false, enableCashPayment: true, enableBankPayment: true, enableSplitPayment: true }
    },
    {
      name: 'Srinivasulu Reddy (Demo Admin)',
      username: 'demo_admin',
      password: demoPasswordHash,
      role: 'admin',
      college: 'Pydah College of Engineering',
      colleges: ['Pydah College of Engineering', 'Pydah Degree College'],
      campuses: [1, 2],
      email: 'admin.demo@pydah.edu.in',
      mobile: '9848000002',
      permissions: rolesMap.admin.permissions,
      isActive: true,
      paymentAccess: { feeCollectionDisabled: false, enableCashPayment: true, enableBankPayment: true, enableSplitPayment: true }
    },
    {
      name: 'Padmavathi Devi (Senior Accountant)',
      username: 'demo_accountant',
      password: demoPasswordHash,
      role: 'accountant',
      college: 'Pydah College of Engineering',
      colleges: ['Pydah College of Engineering', 'Pydah Degree College'],
      campuses: [1],
      email: 'accountant.demo@pydah.edu.in',
      mobile: '9848000003',
      permissions: rolesMap.accountant.permissions,
      isActive: true,
      paymentAccess: { feeCollectionDisabled: false, enableCashPayment: true, enableBankPayment: true, enableSplitPayment: true }
    },
    {
      name: 'Ramesh Babu (Counter Cashier)',
      username: 'demo_cashier',
      password: demoPasswordHash,
      role: 'cashier',
      college: 'Pydah College of Engineering',
      colleges: ['Pydah College of Engineering'],
      campuses: [1],
      courses: ['B.Tech', 'MBA'],
      email: 'cashier.demo@pydah.edu.in',
      mobile: '9848000004',
      permissions: rolesMap.cashier.permissions,
      isActive: true,
      paymentAccess: { feeCollectionDisabled: false, enableCashPayment: true, enableBankPayment: true, enableSplitPayment: false }
    },
    {
      name: 'Dr. K. Rama Krishna (Principal)',
      username: 'demo_approver',
      password: demoPasswordHash,
      role: 'concession_approver',
      college: 'Pydah College of Engineering',
      colleges: ['Pydah College of Engineering', 'Pydah Degree College'],
      email: 'principal.demo@pydah.edu.in',
      mobile: '9848000005',
      permissions: rolesMap.concession_approver.permissions,
      isActive: true,
      paymentAccess: { feeCollectionDisabled: true }
    }
  ];

  for (const u of userDefs) {
    await upsertOne(User, { username: u.username }, u);
  }

  const approverDefs = [
    { name: 'Dr. K. Rama Krishna', designation: 'Principal - Engineering', isActive: true },
    { name: 'Prof. S. Venkata Rao', designation: 'Director - Academics', isActive: true },
    { name: 'Sri M. Narasimha Murthy', designation: 'Dean - Student Affairs', isActive: true }
  ];
  for (const a of approverDefs) {
    await upsertOne(ConcessionApprover, { name: a.name, designation: a.designation }, a);
  }

  console.log(`  - Seeded ${roleDefs.length} roles, ${userDefs.length} demo users, ${approverDefs.length} concession approvers`);
}

async function seedFeeHeadsAndGroups() {
  console.log('\n[2/9] Seeding Fee Heads & Fee Groups...');

  const headDefs = [
    { name: 'Tuition Fee', code: 'TUI01', description: 'Annual academic tuition fee', isActive: true },
    { name: 'Transport Fee', code: 'TRN01', description: 'College bus transportation fee', isActive: true },
    { name: 'Hostel Fee', code: 'HST01', description: 'Hostel accommodation and mess charges', isActive: true },
    { name: 'Library Fee', code: 'LIB01', description: 'Central library & digital resources fee', isActive: true },
    { name: 'Laboratory Fee', code: 'LAB01', description: 'Lab equipment and consumables', isActive: true },
    { name: 'Exam Fee', code: 'EXM01', description: 'Semester examination processing fee', isActive: true },
    { name: 'Admission Fee', code: 'ADM01', description: 'One-time admission registration fee', isActive: true },
    { name: 'Building Fund', code: 'BLD01', description: 'Infrastructure development fund', isActive: true },
    { name: 'Sports Fee', code: 'SPT01', description: 'Sports equipment and facilities', isActive: true },
    { name: 'Identity Card Fee', code: 'IDC01', description: 'Smart ID Card generation', isActive: true },
    { name: 'Club Fee', code: 'CF', description: 'Student technical and cultural clubs', isActive: true },
    { name: 'Student Services FEE', code: 'SSF', description: 'Student welfare and caution deposit services', isActive: true },
    { name: 'Late Fee', code: 'LF01', description: 'Late payment penalty charges', isActive: true }
  ];

  const heads = {};
  for (const h of headDefs) {
    const saved = await upsertOne(FeeHead, { code: h.code }, h);
    heads[h.code] = saved;
  }

  const groupDefs = [
    {
      name: 'Academic Fees',
      code: 'ACAD',
      description: 'Core academic tuition, lab, library, and exam fees',
      feeHeads: [heads.TUI01._id, heads.LIB01._id, heads.LAB01._id, heads.EXM01._id, heads.ADM01._id, heads.BLD01._id, heads.SPT01._id, heads.IDC01._id],
      isActive: true
    },
    {
      name: 'Hostel Fees',
      code: 'HOSTEL',
      description: 'Hostel accommodation and mess charges',
      feeHeads: [heads.HST01._id],
      isActive: true
    },
    {
      name: 'Transport Fees',
      code: 'TRANS',
      description: 'Bus route and stage transport charges',
      feeHeads: [heads.TRN01._id],
      isActive: true
    },
    {
      name: 'Miscellaneous & Late Fees',
      code: 'MISC',
      description: 'Clubs, student services, and late payment penalties',
      feeHeads: [heads.CF._id, heads.SSF._id, heads.LF01._id],
      isActive: true
    }
  ];

  for (const g of groupDefs) {
    await upsertOne(FeeGroup, { code: g.code }, g);
  }

  console.log(`  - Seeded ${headDefs.length} fee heads and ${groupDefs.length} fee groups`);
  return heads;
}

async function seedSettingsAndPaymentConfigs(heads) {
  console.log('\n[3/9] Seeding Global Settings & Payment Accounts...');

  const existingSetting = await Setting.findOne({});
  const settingPayload = {
    showCollegeHeader: true,
    enableCashPayment: true,
    enableBankPayment: true,
    enableSplitPayment: true,
    showCardsUpToCurrentYear: true,
    maskedFeeHeads: [heads.IDC01._id, heads.BLD01._id],
    allowedConcessionFeeHeads: [heads.TUI01._id, heads.HST01._id, heads.TRN01._id],
    maskName: 'Processing Fee',
    paperSize: 'A4',
    copiesPerPage: 2,
    enableCustomReceiptSequence: true,
    receiptSequenceSeparator: '/',
    receiptSequencePadding: 5,
    receiptSequenceResetMonth: 4,
    receiptSequenceResetDay: 1,
    paymentAccessAutoReset: true,
    paymentAccessResetHour: 9,
    paymentAccessResetMinute: 0,
    emailReportEnabled: true,
    emailReportHour: 18,
    emailReportMinute: 30,
    emailReportRecipients: 'accounts-demo@pydah.edu.in',
    excessFeeHead: heads.TUI01._id
  };

  if (existingSetting) {
    await Setting.updateOne({ _id: existingSetting._id }, { $set: settingPayload });
  } else {
    await Setting.create(settingPayload);
  }

  const paymentDefs = [
    {
      is_global: true,
      account_name: 'Pydah Central Fee Collection A/C',
      bank_name: 'HDFC Bank',
      account_number: '50200048192011',
      ifsc_code: 'HDFC0001042',
      upi_id: 'pydahfees@hdfcbank',
      is_active: true
    },
    {
      is_global: false,
      college: 'Pydah College of Engineering',
      course: 'B.Tech',
      account_name: 'Pydah Engineering Tuition A/C',
      bank_name: 'State Bank of India',
      account_number: '39104829100',
      ifsc_code: 'SBIN0004218',
      upi_id: 'pydahengg@sbi',
      is_active: true
    },
    {
      is_global: false,
      college: 'Pydah Degree College',
      course: 'B.Sc',
      account_name: 'Pydah Degree Fee A/C',
      bank_name: 'ICICI Bank',
      account_number: '004205009182',
      ifsc_code: 'ICIC0000042',
      upi_id: 'pydahdegree@icici',
      is_active: true
    }
  ];

  const paymentConfigs = [];
  for (const p of paymentDefs) {
    paymentConfigs.push(await upsertOne(PaymentConfig, { account_number: p.account_number }, p));
  }

  console.log(`  - Seeded global settings and ${paymentConfigs.length} bank/UPI payment accounts`);
  return paymentConfigs;
}

async function seedLateFeeConfigs(heads) {
  console.log('\n[4/9] Seeding Default, Service & Academic Late Fee Configs...');

  const defaultConfigs = [
    {
      termsCount: 2,
      lateFeeHead: heads.LF01._id,
      terms: [
        { termNumber: 1, dueDateMode: 'offset', referenceSemester: 1, dueOffsetDays: 30, dueDescription: '30 days from Sem 1 start' },
        { termNumber: 2, dueDateMode: 'offset', referenceSemester: 2, dueOffsetDays: 30, dueDescription: '30 days from Sem 2 start' }
      ],
      isActive: true
    },
    {
      termsCount: 3,
      lateFeeHead: heads.LF01._id,
      terms: [
        { termNumber: 1, dueDateMode: 'offset', referenceSemester: 1, dueOffsetDays: 15, dueDescription: '15 days from Sem 1 start' },
        { termNumber: 2, dueDateMode: 'offset', referenceSemester: 1, dueOffsetDays: 75, dueDescription: 'Mid-semester installment' },
        { termNumber: 3, dueDateMode: 'offset', referenceSemester: 2, dueOffsetDays: 30, dueDescription: '30 days from Sem 2 start' }
      ],
      isActive: true
    }
  ];

  for (const dc of defaultConfigs) {
    await upsertOne(DefaultLateFeeConfig, { termsCount: dc.termsCount }, dc);
  }

  const serviceConfigs = [
    {
      type: 'HOSTEL',
      academicYear: '2026-2027',
      applicableFeeHead: heads.HST01._id,
      defaultTermsCount: 2,
      defaultTerms: [
        { termNumber: 1, percentage: 50 },
        { termNumber: 2, percentage: 50 }
      ],
      lateFeeRules: [
        {
          termsCount: 2,
          lateFeeHead: heads.LF01._id,
          terms: [
            { termNumber: 1, lateFeeAmount: 500, dueDateMode: 'fixed', fixedDueDate: daysAgo(20), dueDescription: 'Hostel Term 1 Due' },
            { termNumber: 2, lateFeeAmount: 500, dueDateMode: 'fixed', fixedDueDate: daysFromNow(60), dueDescription: 'Hostel Term 2 Due' }
          ]
        }
      ],
      isActive: true
    },
    {
      type: 'TRANSPORT',
      academicYear: '2026-2027',
      applicableFeeHead: heads.TRN01._id,
      defaultTermsCount: 2,
      defaultTerms: [
        { termNumber: 1, percentage: 60 },
        { termNumber: 2, percentage: 40 }
      ],
      lateFeeRules: [
        {
          termsCount: 2,
          lateFeeHead: heads.LF01._id,
          terms: [
            { termNumber: 1, lateFeeAmount: 300, dueDateMode: 'fixed', fixedDueDate: daysAgo(15), dueDescription: 'Transport Term 1 Due' },
            { termNumber: 2, lateFeeAmount: 300, dueDateMode: 'fixed', fixedDueDate: daysFromNow(50), dueDescription: 'Transport Term 2 Due' }
          ]
        }
      ],
      isActive: true
    }
  ];

  for (const sc of serviceConfigs) {
    await upsertOne(ServiceLateFeeConfig, { type: sc.type, academicYear: sc.academicYear }, sc);
  }

  const academicLateRules = [
    {
      college: 'Pydah College of Engineering',
      course: 'B.Tech',
      branch: 'CSE',
      batch: '2025',
      studentYear: 2,
      categories: ['CONV', 'MANG'],
      feeHead: heads.TUI01._id,
      termMappings: [
        { termNumber: 1, studentYear: 2, semester: 1, dueEventType: 'START_DATE', offsetDays: 30 },
        { termNumber: 2, studentYear: 2, semester: 2, dueEventType: 'START_DATE', offsetDays: 30 }
      ],
      penaltyType: 'Fixed',
      penaltyValue: 500,
      isActive: true
    }
  ];

  for (const lr of academicLateRules) {
    await upsertOne(
      LateFeeConfig,
      { college: lr.college, course: lr.course, branch: lr.branch, batch: lr.batch, studentYear: lr.studentYear, feeHead: lr.feeHead },
      lr
    );
  }

  console.log('  - Seeded default, service (Hostel/Transport), and academic late-fee configs');
}

async function seedTransportRoutes() {
  console.log('\n[5/9] Seeding Transport Routes & Stages...');

  const routeDefs = [
    {
      name: 'Route 1: Kakinada City to Campus',
      code: 'RT-001',
      description: 'Covers Bhanugudi, Main Road, Jagannaickpur, and Madhavapatnam',
      status: 'Active',
      stages: [
        { stageCode: 'ST-101', stageName: 'Bhanugudi', stopOrder: 1, amount: 15000 },
        { stageCode: 'ST-102', stageName: 'Main Road', stopOrder: 2, amount: 14000 },
        { stageCode: 'ST-103', stageName: 'Jagannaickpur', stopOrder: 3, amount: 13000 },
        { stageCode: 'ST-104', stageName: 'Madhavapatnam', stopOrder: 4, amount: 10000 }
      ]
    },
    {
      name: 'Route 2: Samalkot to Campus',
      code: 'RT-002',
      description: 'Covers Samalkot, Peddapuram, and ADB Road',
      status: 'Active',
      stages: [
        { stageCode: 'ST-201', stageName: 'Samalkot Bus Stand', stopOrder: 1, amount: 12000 },
        { stageCode: 'ST-202', stageName: 'Peddapuram', stopOrder: 2, amount: 11000 },
        { stageCode: 'ST-203', stageName: 'ADB Road', stopOrder: 3, amount: 8000 }
      ]
    },
    {
      name: 'Route 3: Pithapuram to Campus',
      code: 'RT-003',
      description: 'Direct highway route from Pithapuram',
      status: 'Active',
      stages: [
        { stageCode: 'ST-301', stageName: 'Pithapuram Market', stopOrder: 1, amount: 14000 },
        { stageCode: 'ST-302', stageName: 'Gollaprolu', stopOrder: 2, amount: 13000 },
        { stageCode: 'ST-303', stageName: 'Chebrolu', stopOrder: 3, amount: 12000 }
      ]
    },
    {
      name: 'Route 4: Amalapuram to Campus',
      code: 'RT-004',
      description: 'Konaseema corridor via Yanam',
      status: 'Active',
      stages: [
        { stageCode: 'ST-401', stageName: 'Amalapuram Clock Tower', stopOrder: 1, amount: 18000 },
        { stageCode: 'ST-402', stageName: 'Mummidivaram', stopOrder: 2, amount: 16000 },
        { stageCode: 'ST-403', stageName: 'Yanam', stopOrder: 3, amount: 13500 }
      ]
    }
  ];

  const stageFareMap = {};
  for (const r of routeDefs) {
    const savedRoute = await upsertOne(
      TransportRoute,
      { code: r.code },
      { name: r.name, code: r.code, description: r.description, status: r.status }
    );
    for (const s of r.stages) {
      await upsertOne(
        RouteStage,
        { routeId: savedRoute._id, stageName: s.stageName },
        { routeId: savedRoute._id, ...s }
      );
      stageFareMap[`${r.code}:${s.stageName}`] = s.amount;
    }
  }

  console.log(`  - Seeded ${routeDefs.length} transport routes and ${Object.keys(stageFareMap).length} stages`);
  return stageFareMap;
}

async function seedFeeStructures(heads) {
  console.log('\n[6/9] Seeding Fee Structures...');

  const defs = [
    // Pydah College of Engineering — B.Tech CSE (Batch 2025, Year 2)
    { feeHead: heads.TUI01._id, college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'CSE', branchId: 1, batch: '2025', category: 'CONV', studentYear: 2, semester: null, amount: 65000, isScholarshipApplicable: true, lateFeeHead: heads.LF01._id, terms: [{ termNumber: 1, percentage: 50, amount: 32500, lateFeeAmount: 500, dueDateMode: 'fixed', fixedDueDate: daysAgo(25), dueDescription: 'Term 1 Due' }, { termNumber: 2, percentage: 50, amount: 32500, lateFeeAmount: 500, dueDateMode: 'fixed', fixedDueDate: daysFromNow(45), dueDescription: 'Term 2 Due' }] },
    { feeHead: heads.TUI01._id, college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'CSE', branchId: 1, batch: '2025', category: 'MANG', studentYear: 2, semester: null, amount: 110000, isScholarshipApplicable: false, lateFeeHead: heads.LF01._id, terms: [{ termNumber: 1, percentage: 50, amount: 55000, lateFeeAmount: 1000, dueDateMode: 'fixed', fixedDueDate: daysAgo(25), dueDescription: 'Term 1 Due' }, { termNumber: 2, percentage: 50, amount: 55000, lateFeeAmount: 1000, dueDateMode: 'fixed', fixedDueDate: daysFromNow(45), dueDescription: 'Term 2 Due' }] },
    { feeHead: heads.TUI01._id, college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'CSE', branchId: 1, batch: '2025', category: 'SPOT', studentYear: 2, semester: null, amount: 75000, isScholarshipApplicable: false, lateFeeHead: heads.LF01._id, terms: [{ termNumber: 1, percentage: 100, amount: 75000, lateFeeAmount: 500, dueDateMode: 'fixed', fixedDueDate: daysAgo(10), dueDescription: 'Annual Fee' }] },
    { feeHead: heads.LAB01._id, college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'CSE', branchId: 1, batch: '2025', category: 'CONV', studentYear: 2, semester: null, amount: 5000, isTermsDivided: false, terms: [{ termNumber: 1, percentage: 100, amount: 5000 }] },
    { feeHead: heads.LIB01._id, college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'CSE', branchId: 1, batch: '2025', category: 'CONV', studentYear: 2, semester: null, amount: 2500, isTermsDivided: false, terms: [{ termNumber: 1, percentage: 100, amount: 2500 }] },

    // Pydah College of Engineering — B.Tech ECE (Batch 2024, Year 3)
    { feeHead: heads.TUI01._id, college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'ECE', branchId: 2, batch: '2024', category: 'CONV', studentYear: 3, semester: null, amount: 65000, isScholarshipApplicable: true, lateFeeHead: heads.LF01._id, terms: [{ termNumber: 1, percentage: 50, amount: 32500, lateFeeAmount: 500, dueDateMode: 'fixed', fixedDueDate: daysAgo(20), dueDescription: 'Term 1 Due' }, { termNumber: 2, percentage: 50, amount: 32500, lateFeeAmount: 500, dueDateMode: 'fixed', fixedDueDate: daysFromNow(45), dueDescription: 'Term 2 Due' }] },
    { feeHead: heads.TUI01._id, college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'ECE', branchId: 2, batch: '2024', category: 'MANG', studentYear: 3, semester: null, amount: 105000, isScholarshipApplicable: false, lateFeeHead: heads.LF01._id, terms: [{ termNumber: 1, percentage: 50, amount: 52500, lateFeeAmount: 1000, dueDateMode: 'fixed', fixedDueDate: daysAgo(20), dueDescription: 'Term 1 Due' }, { termNumber: 2, percentage: 50, amount: 52500, lateFeeAmount: 1000, dueDateMode: 'fixed', fixedDueDate: daysFromNow(45), dueDescription: 'Term 2 Due' }] },

    // Pydah College of Engineering — B.Tech MECH (Batch 2026, Year 1)
    { feeHead: heads.TUI01._id, college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'MECH', branchId: 3, batch: '2026', category: 'CONV', studentYear: 1, semester: null, amount: 60000, isScholarshipApplicable: true, lateFeeHead: heads.LF01._id, terms: [{ termNumber: 1, percentage: 50, amount: 30000, lateFeeAmount: 500, dueDateMode: 'fixed', fixedDueDate: daysFromNow(15), dueDescription: 'Term 1 Due' }, { termNumber: 2, percentage: 50, amount: 30000, lateFeeAmount: 500, dueDateMode: 'fixed', fixedDueDate: daysFromNow(90), dueDescription: 'Term 2 Due' }] },
    { feeHead: heads.TUI01._id, college: 'Pydah College of Engineering', collegeId: 1, course: 'B.Tech', courseId: 1, branch: 'MECH', branchId: 3, batch: '2026', category: 'MANG', studentYear: 1, semester: null, amount: 95000, isScholarshipApplicable: false, lateFeeHead: heads.LF01._id, terms: [{ termNumber: 1, percentage: 50, amount: 47500, lateFeeAmount: 750, dueDateMode: 'fixed', fixedDueDate: daysFromNow(15), dueDescription: 'Term 1 Due' }, { termNumber: 2, percentage: 50, amount: 47500, lateFeeAmount: 750, dueDateMode: 'fixed', fixedDueDate: daysFromNow(90), dueDescription: 'Term 2 Due' }] },

    // Pydah College of Engineering — MBA (Batch 2026, Year 1)
    { feeHead: heads.TUI01._id, college: 'Pydah College of Engineering', collegeId: 1, course: 'MBA', courseId: 2, branch: 'Finance & HR', branchId: 4, batch: '2026', category: 'CONV', studentYear: 1, semester: null, amount: 55000, isScholarshipApplicable: true, terms: [{ termNumber: 1, percentage: 50, amount: 27500 }, { termNumber: 2, percentage: 50, amount: 27500 }] },
    { feeHead: heads.TUI01._id, college: 'Pydah College of Engineering', collegeId: 1, course: 'MBA', courseId: 2, branch: 'Finance & HR', branchId: 4, batch: '2026', category: 'MANG', studentYear: 1, semester: null, amount: 80000, isScholarshipApplicable: false, terms: [{ termNumber: 1, percentage: 50, amount: 40000 }, { termNumber: 2, percentage: 50, amount: 40000 }] },

    // Pydah Degree College — B.Sc & B.Com
    { feeHead: heads.TUI01._id, college: 'Pydah Degree College', collegeId: 2, course: 'B.Sc', courseId: 3, branch: 'MPCS', branchId: 5, batch: '2025', category: 'CONV', studentYear: 2, semester: null, amount: 28000, isScholarshipApplicable: true, terms: [{ termNumber: 1, percentage: 50, amount: 14000 }, { termNumber: 2, percentage: 50, amount: 14000 }] },
    { feeHead: heads.TUI01._id, college: 'Pydah Degree College', collegeId: 2, course: 'B.Sc', courseId: 3, branch: 'MSCS', branchId: 6, batch: '2025', category: 'MANG', studentYear: 2, semester: null, amount: 36000, isScholarshipApplicable: false, terms: [{ termNumber: 1, percentage: 50, amount: 18000 }, { termNumber: 2, percentage: 50, amount: 18000 }] },
    { feeHead: heads.TUI01._id, college: 'Pydah Degree College', collegeId: 2, course: 'B.Sc', courseId: 3, branch: 'MSCS', branchId: 6, batch: '2025', category: 'CONV', studentYear: 2, semester: null, amount: 28000, isScholarshipApplicable: true, terms: [{ termNumber: 1, percentage: 50, amount: 14000 }, { termNumber: 2, percentage: 50, amount: 14000 }] },
    { feeHead: heads.TUI01._id, college: 'Pydah Degree College', collegeId: 2, course: 'B.Com', courseId: 4, branch: 'Computers', branchId: 7, batch: '2026', category: 'CONV', studentYear: 1, semester: null, amount: 24000, isScholarshipApplicable: true, terms: [{ termNumber: 1, percentage: 50, amount: 12000 }, { termNumber: 2, percentage: 50, amount: 12000 }] },
    { feeHead: heads.TUI01._id, college: 'Pydah Degree College', collegeId: 2, course: 'B.Com', courseId: 4, branch: 'Computers', branchId: 7, batch: '2026', category: 'MANG', studentYear: 1, semester: null, amount: 32000, isScholarshipApplicable: false, terms: [{ termNumber: 1, percentage: 50, amount: 16000 }, { termNumber: 2, percentage: 50, amount: 16000 }] }
  ];

  const structureMap = {};
  for (const d of defs) {
    const filter = {
      feeHead: d.feeHead,
      college: d.college,
      course: d.course,
      branch: d.branch,
      batch: d.batch,
      category: d.category,
      studentYear: d.studentYear,
      semester: d.semester
    };
    const saved = await upsertOne(FeeStructure, filter, d);
    const key = `${d.college}|${d.course}|${d.branch}|${d.batch}|${d.category}|${d.studentYear}|${d.feeHead}`;
    structureMap[key] = saved;
  }

  console.log(`  - Seeded ${defs.length} fee structures`);
  return structureMap;
}

async function seedStudentFeesAndTransactions(heads, stageFareMap, structureMap, paymentConfigs) {
  console.log('\n[7/9] Seeding Student Fee Demands, Receipt Sequences & Transactions...');

  const academicYear = '2026-2027';
  const financialYear = '2026-27';
  const centralAcc = paymentConfigs[0];
  const enggAcc = paymentConfigs[1];
  const degAcc = paymentConfigs[2];

  const seqCounters = {
    'PCE|BTECH|ACAD': 1,
    'PCE|MBA|ACAD': 1,
    'PDC|BSC|ACAD': 1,
    'PDC|BCOM|ACAD': 1
  };

  const nextReceipt = (college, course) => {
    const colCode = college === 'Pydah College of Engineering' ? 'PCE' : 'PDC';
    const crsCode = course.replace(/\./g, '').toUpperCase();
    const key = `${colCode}|${crsCode}|ACAD`;
    const num = seqCounters[key] || 1;
    seqCounters[key] = num + 1;
    return `${colCode}/${crsCode}/ACAD/${financialYear}/${String(num).padStart(5, '0')}`;
  };

  let feeDemandCount = 0;
  let txnCount = 0;

  for (let idx = 0; idx < DEMO_STUDENTS.length; idx++) {
    const s = DEMO_STUDENTS[idx];
    const tuitionKey = `${s.college}|${s.course}|${s.branch}|${s.batch}|${s.studType}|${s.studentYear}|${heads.TUI01._id}`;
    const tuitionStructure = structureMap[tuitionKey];
    const tuitionAmount = tuitionStructure ? tuitionStructure.amount : 50000;
    const isEngg = s.college === 'Pydah College of Engineering';
    const acc = isEngg ? enggAcc : degAcc;

    // 1. Tuition Demand
    await upsertOne(
      StudentFee,
      { studentId: s.admissionNumber, feeHead: heads.TUI01._id, academicYear, studentYear: s.studentYear, semester: null, remarks: 'Academic Tuition Fee' },
      {
        studentId: s.admissionNumber,
        studentName: s.studentName,
        feeHead: heads.TUI01._id,
        structureId: tuitionStructure ? tuitionStructure._id : undefined,
        college: s.college,
        course: s.course,
        branch: s.branch,
        academicYear,
        studentYear: s.studentYear,
        semester: null,
        amount: tuitionAmount,
        isScholarshipApplicable: tuitionStructure ? tuitionStructure.isScholarshipApplicable : false,
        stud_type: s.studType,
        remarks: 'Academic Tuition Fee'
      }
    );
    feeDemandCount++;

    // 2. Lab & Library Demands for B.Tech
    if (s.course === 'B.Tech') {
      for (const [code, amt, label] of [[heads.LAB01, 5000, 'Laboratory Fee'], [heads.LIB01, 2500, 'Library Fee']]) {
        await upsertOne(
          StudentFee,
          { studentId: s.admissionNumber, feeHead: code._id, academicYear, studentYear: s.studentYear, semester: null, remarks: label },
          {
            studentId: s.admissionNumber,
            studentName: s.studentName,
            feeHead: code._id,
            college: s.college,
            course: s.course,
            branch: s.branch,
            academicYear,
            studentYear: s.studentYear,
            semester: null,
            amount: amt,
            stud_type: s.studType,
            remarks: label
          }
        );
        feeDemandCount++;
      }
    }

    // 3. Transport Demand
    let transportAmount = 0;
    if (s.transport && s.route && s.stage) {
      transportAmount = stageFareMap[`${s.route}:${s.stage}`] || 12000;
      await upsertOne(
        StudentFee,
        { studentId: s.admissionNumber, feeHead: heads.TRN01._id, academicYear, studentYear: s.studentYear, semester: null, remarks: `Transport: ${s.route} - ${s.stage}` },
        {
          studentId: s.admissionNumber,
          studentName: s.studentName,
          feeHead: heads.TRN01._id,
          college: s.college,
          course: s.course,
          branch: s.branch,
          academicYear,
          studentYear: s.studentYear,
          semester: null,
          amount: transportAmount,
          stud_type: s.studType,
          remarks: `Transport: ${s.route} - ${s.stage}`
        }
      );
      feeDemandCount++;
    }

    // 4. Hostel Demand
    let hostelAmount = 0;
    if (s.hostel) {
      hostelAmount = s.studType === 'MANG' ? 68000 : 58000;
      await upsertOne(
        StudentFee,
        { studentId: s.admissionNumber, feeHead: heads.HST01._id, academicYear, studentYear: s.studentYear, semester: null, remarks: `Hostel (${academicYear})` },
        {
          studentId: s.admissionNumber,
          studentName: s.studentName,
          feeHead: heads.HST01._id,
          college: s.college,
          course: s.course,
          branch: s.branch,
          academicYear,
          studentYear: s.studentYear,
          semester: null,
          amount: hostelAmount,
          stud_type: s.studType,
          remarks: `Hostel (${academicYear})`
        }
      );
      feeDemandCount++;
    }

    // 5. Late Fee Demand for UNPAID_LATE profile
    if (s.feeProfile === 'UNPAID_LATE') {
      await upsertOne(
        StudentFee,
        { studentId: s.admissionNumber, feeHead: heads.LF01._id, academicYear, studentYear: s.studentYear, semester: 1, termNumber: 1, remarks: 'Late Fee Term 1' },
        {
          studentId: s.admissionNumber,
          studentName: s.studentName,
          feeHead: heads.LF01._id,
          college: s.college,
          course: s.course,
          branch: s.branch,
          academicYear,
          studentYear: s.studentYear,
          semester: 1,
          termNumber: 1,
          amount: 500,
          stud_type: s.studType,
          remarks: 'Late Fee Term 1'
        }
      );
      feeDemandCount++;
    }

    // 6. Transactions by feeProfile
    const createTxn = async (overrides) => {
      const base = {
        studentId: s.admissionNumber,
        studentName: s.studentName,
        college: s.college,
        collegeId: s.collegeId,
        course: s.course,
        courseId: s.courseId,
        branch: s.branch,
        branchId: s.branchId,
        pinNo: s.pinNo,
        admissionNumber: s.admissionNumber,
        studentYear: String(s.studentYear),
        semester: '1',
        transactionType: 'DEBIT',
        status: 'active',
        collectedBy: idx % 2 === 0 ? 'demo_cashier' : 'demo_accountant',
        collectedByName: idx % 2 === 0 ? 'Ramesh Babu (Counter Cashier)' : 'Padmavathi Devi (Senior Accountant)',
        paymentConfigId: acc._id,
        depositedToAccount: acc.account_name,
        ...overrides
      };
      await upsertOne(
        Transaction,
        { studentId: base.studentId, feeHead: base.feeHead, receiptNumber: base.receiptNumber, remarks: base.remarks },
        base
      );
      txnCount++;
    };

    if (s.feeProfile === 'PAID_FULL') {
      const rNo = nextReceipt(s.college, s.course);
      const pDate = daysAgo((idx % 7) * 5); // includes today (0 days ago) for daily stats
      await createTxn({
        feeHead: heads.TUI01._id,
        amount: tuitionAmount,
        paymentDate: pDate,
        paymentMode: idx % 3 === 0 ? 'UPI' : (idx % 3 === 1 ? 'Cash' : 'Bank'),
        referenceNo: idx % 3 === 1 ? undefined : `UPI${2026000 + idx}`,
        receiptNumber: rNo,
        remarks: 'Full Tuition Payment (Demo)'
      });
      if (transportAmount > 0) {
        await createTxn({
          feeHead: heads.TRN01._id,
          amount: transportAmount,
          paymentDate: pDate,
          paymentMode: 'UPI',
          referenceNo: `TRN${2026000 + idx}`,
          receiptNumber: rNo,
          paymentConfigId: centralAcc._id,
          depositedToAccount: centralAcc.account_name,
          remarks: 'Transport Fee Full Payment (Demo)'
        });
      }
      if (hostelAmount > 0) {
        await createTxn({
          feeHead: heads.HST01._id,
          amount: hostelAmount,
          paymentDate: pDate,
          paymentMode: 'Bank',
          referenceNo: `NEFT${9026000 + idx}`,
          receiptNumber: rNo,
          remarks: 'Hostel Fee Full Payment (Demo)'
        });
      }
    } else if (s.feeProfile === 'PARTIAL' || s.feeProfile === 'PARTIAL_RTF') {
      const rNo = nextReceipt(s.college, s.course);
      const paidAmt = Math.round(tuitionAmount * 0.4);
      await createTxn({
        feeHead: heads.TUI01._id,
        amount: paidAmt,
        paymentDate: daysAgo(12 + idx),
        paymentMode: idx % 2 === 0 ? 'Cash' : 'Cheque',
        bankName: idx % 2 === 0 ? undefined : 'Andhra Bank',
        referenceNo: idx % 2 === 0 ? undefined : `CHQ-${50010 + idx}`,
        receiptNumber: rNo,
        remarks: 'Term 1 Installment Paid (Demo)'
      });
    } else if (s.feeProfile === 'PAID_CONCESSION') {
      const rNo = nextReceipt(s.college, s.course);
      const concessionAmt = 10000;
      await createTxn({
        feeHead: heads.TUI01._id,
        amount: tuitionAmount - concessionAmt,
        paymentDate: daysAgo(3),
        paymentMode: 'Card',
        referenceNo: `POS${88120 + idx}`,
        receiptNumber: rNo,
        remarks: 'Tuition Net Payment after Concession (Demo)'
      });
    } else if (s.feeProfile === 'EXCESS_PAID') {
      const rNo = nextReceipt(s.college, s.course);
      await createTxn({
        feeHead: heads.TUI01._id,
        amount: tuitionAmount + 5000,
        paymentDate: daysAgo(1),
        paymentMode: 'Net Banking',
        referenceNo: `NB${77120 + idx}`,
        receiptNumber: rNo,
        remarks: 'Tuition + Excess Advance Paid (Demo)'
      });
    }
  }

  // Seed Cancelled & Transferred Audit Transactions on 25PCE101 and 24PCE204
  const cancelReceipt = nextReceipt('Pydah College of Engineering', 'B.Tech');
  await upsertOne(
    Transaction,
    { studentId: '24PCE204', receiptNumber: cancelReceipt, remarks: 'Duplicate Cheque Entry - Cancelled (Demo)' },
    {
      studentId: '24PCE204',
      studentName: 'Rohith Kumar Raju',
      college: 'Pydah College of Engineering',
      collegeId: 1,
      course: 'B.Tech',
      courseId: 1,
      branch: 'ECE',
      branchId: 2,
      pinNo: '24671A0404',
      admissionNumber: '24PCE204',
      studentYear: '3',
      semester: '1',
      feeHead: heads.TUI01._id,
      amount: 15000,
      paymentDate: daysAgo(8),
      transactionType: 'DEBIT',
      paymentMode: 'Cheque',
      bankName: 'SBI',
      referenceNo: 'CHQ-99881',
      receiptNumber: cancelReceipt,
      status: 'cancelled',
      collectedBy: 'demo_cashier',
      collectedByName: 'Ramesh Babu (Counter Cashier)',
      cancelledBy: 'demo_admin',
      cancelledByName: 'Srinivasulu Reddy (Demo Admin)',
      cancelledAt: daysAgo(7),
      cancellationReason: 'Cheque bounced / re-entered via UPI',
      remarks: 'Duplicate Cheque Entry - Cancelled (Demo)'
    }
  );
  txnCount++;

  // Receipt sequences
  for (const [k, nextNum] of Object.entries(seqCounters)) {
    const [collegeCode, courseCode, groupCode] = k.split('|');
    await upsertOne(
      ReceiptSequence,
      { collegeCode, courseCode, groupCode, financialYear },
      { collegeCode, courseCode, groupCode, financialYear, nextNumber: nextNum }
    );
  }

  console.log(`  - Seeded ${feeDemandCount} student fee demands and ${txnCount} transactions`);
}

async function seedConcessionsAndProceedings(heads, paymentConfigs) {
  console.log('\n[8/9] Seeding Concessions, Overall Concessions, Proceedings & Permissions...');

  const enggAcc = paymentConfigs[1];

  // 1. Single Concession Requests (APPROVED, PENDING, REJECTED)
  const concDefs = [
    {
      studentId: '25PCE103',
      studentName: 'Harsha Vardhan Naidu',
      studentPin: '25671A0503',
      voucherId: 'CONC-BTECH-001',
      feeHead: heads.TUI01._id,
      amount: 10000,
      reason: 'Merit Scholarship - EAMCET Rank under 5000',
      studentYear: '2',
      semester: '1',
      college: 'Pydah College of Engineering',
      course: 'B.Tech',
      branch: 'CSE',
      batch: '2025',
      type: 'Single',
      status: 'APPROVED',
      requestedBy: 'demo_accountant',
      approvedBy: 'demo_approver',
      approvedAt: daysAgo(4),
      concessionGivenBy: 'Dr. K. Rama Krishna'
    },
    {
      studentId: '25PDC503',
      studentName: 'Bhavana Padmavathi',
      studentPin: '25081S0201',
      voucherId: 'CONC-BSC-001',
      feeHead: heads.TUI01._id,
      amount: 5000,
      reason: 'Siblings Studying in Pydah Group Concession',
      studentYear: '2',
      semester: '1',
      college: 'Pydah Degree College',
      course: 'B.Sc',
      branch: 'MSCS',
      batch: '2025',
      type: 'Single',
      status: 'APPROVED',
      requestedBy: 'demo_accountant',
      approvedBy: 'demo_approver',
      approvedAt: daysAgo(3),
      concessionGivenBy: 'Prof. S. Venkata Rao'
    },
    {
      studentId: '24PCE204',
      studentName: 'Rohith Kumar Raju',
      studentPin: '24671A0404',
      voucherId: 'CONC-BTECH-002',
      feeHead: heads.TRN01._id,
      amount: 3000,
      reason: 'Financial Hardship - Transport Fee Waiver Request',
      studentYear: '3',
      semester: '1',
      college: 'Pydah College of Engineering',
      course: 'B.Tech',
      branch: 'ECE',
      batch: '2024',
      type: 'Single',
      status: 'PENDING',
      requestedBy: 'demo_accountant'
    },
    {
      studentId: '26PCE302',
      studentName: 'Sravani Mahalakshmi',
      studentPin: '26671A0302',
      voucherId: 'CONC-BTECH-003',
      feeHead: heads.TUI01._id,
      amount: 15000,
      reason: 'Sports Quota Fee Reduction Request',
      studentYear: '1',
      semester: '1',
      college: 'Pydah College of Engineering',
      course: 'B.Tech',
      branch: 'MECH',
      batch: '2026',
      type: 'Single',
      status: 'REJECTED',
      requestedBy: 'demo_accountant',
      approvedBy: 'demo_approver',
      approvedAt: daysAgo(2),
      rejectionReason: 'State-level sports certificate not attached'
    }
  ];

  for (const c of concDefs) {
    const savedConc = await upsertOne(ConcessionRequest, { studentId: c.studentId, voucherId: c.voucherId }, c);
    if (c.status === 'APPROVED') {
      await upsertOne(
        Transaction,
        { studentId: c.studentId, concessionRequestId: savedConc._id },
        {
          studentId: c.studentId,
          studentName: c.studentName,
          college: c.college,
          course: c.course,
          branch: c.branch,
          pinNo: c.studentPin,
          admissionNumber: c.studentId,
          studentYear: c.studentYear,
          semester: c.semester,
          feeHead: c.feeHead,
          amount: c.amount,
          paymentDate: c.approvedAt,
          transactionType: 'CREDIT',
          paymentMode: 'Waiver',
          concessionRequestId: savedConc._id,
          receiptNumber: c.voucherId,
          collectedBy: c.approvedBy,
          collectedByName: c.concessionGivenBy,
          status: 'active',
          remarks: `Concession Waiver: ${c.reason}`
        }
      );
    }
  }

  // 2. Overall Concession Requests (Declaration module)
  const overallDefs = [
    {
      admissionNumber: '25PCE103',
      studentName: 'Harsha Vardhan Naidu',
      pinNo: '25671A0503',
      college: 'Pydah College of Engineering',
      course: 'B.Tech',
      branch: 'CSE',
      batch: '2025',
      category: 'MANG',
      concessions: [
        { feeHeadId: String(heads.TUI01._id), feeHeadCode: 'TUI01', studentYear: 2, semester: null, amount: 90000, concessionType: 'REVISED', remarks: 'Management quota revised fee fixed at 90k' }
      ],
      remarks: 'Approved revised annual package by Management',
      status: 'APPROVED',
      requestedBy: 'demo_accountant',
      requestedByName: 'Padmavathi Devi',
      approvedBy: 'demo_approver',
      approvedByName: 'Dr. K. Rama Krishna',
      concessionGivenBy: 'Dr. K. Rama Krishna'
    },
    {
      admissionNumber: '26PCE402',
      studentName: 'Keerthana Reddy',
      pinNo: '26671E0002',
      college: 'Pydah College of Engineering',
      course: 'MBA',
      branch: 'Finance & HR',
      batch: '2026',
      category: 'MANG',
      concessions: [
        { feeHeadId: String(heads.TUI01._id), feeHeadCode: 'TUI01', studentYear: 1, semester: null, amount: 15000, concessionType: 'CONCESSION', remarks: 'Alumni sibling discount' }
      ],
      remarks: 'Pending Principal approval for MBA concession',
      status: 'PENDING',
      requestedBy: 'demo_accountant',
      requestedByName: 'Padmavathi Devi'
    }
  ];

  for (const oc of overallDefs) {
    await upsertOne(OverallConcessionRequest, { admissionNumber: oc.admissionNumber, remarks: oc.remarks }, oc);
  }

  // 3. Proceedings & ProceedingStudents (Completed, Verified, Pending)
  const rtfStudents = DEMO_STUDENTS.filter((s) => s.feeProfile === 'PARTIAL_RTF' && s.college === 'Pydah College of Engineering');
  const completedProc = await upsertOne(
    Proceeding,
    { proceedingNumber: 'PROC/AP/JVD/2026-001', course: 'B.Tech' },
    {
      proceedingNumber: 'PROC/AP/JVD/2026-001',
      proceedingDate: daysAgo(15),
      amount: rtfStudents.length * 35000,
      shareAmount: 35000,
      bankCreditedAmount: rtfStudents.length * 35000,
      bankAccount: enggAcc.account_name,
      bankCreditedDate: daysAgo(14),
      college: 'Pydah College of Engineering',
      collegeId: 1,
      course: 'B.Tech',
      courseId: 1,
      caste: 'BC/SC/ST',
      batch: '2024-2025',
      academicYear: '2026-2027',
      feeHead: heads.TUI01._id,
      proceedingNature: 'College Account',
      status: 'Completed',
      transactionsGenerated: true,
      requestedBy: 'demo_accountant',
      requestedByName: 'Padmavathi Devi',
      verifiedBy: 'demo_admin',
      verifiedByName: 'Srinivasulu Reddy',
      verifiedAt: daysAgo(13),
      approvedBy: 'demo_approver',
      approvedByName: 'Dr. K. Rama Krishna',
      approvedAt: daysAgo(12),
      isActive: true
    }
  );

  for (const st of rtfStudents) {
    await upsertOne(
      ProceedingStudent,
      { proceedingId: completedProc._id, studentId: st.admissionNumber },
      {
        proceedingId: completedProc._id,
        studentId: st.admissionNumber,
        studentName: st.studentName,
        admissionNumber: st.admissionNumber,
        pinNo: st.pinNo,
        college: st.college,
        collegeId: st.collegeId,
        course: st.course,
        courseId: st.courseId,
        branch: st.branch,
        branchId: st.branchId,
        caste: st.caste,
        batch: st.batch,
        studentYear: String(st.studentYear),
        proceedingYear: st.studentYear,
        shareAmount: 35000
      }
    );

    // Linked RTF Transaction
    await upsertOne(
      Transaction,
      { studentId: st.admissionNumber, proceedingId: completedProc._id },
      {
        studentId: st.admissionNumber,
        studentName: st.studentName,
        college: st.college,
        collegeId: st.collegeId,
        course: st.course,
        courseId: st.courseId,
        branch: st.branch,
        branchId: st.branchId,
        pinNo: st.pinNo,
        admissionNumber: st.admissionNumber,
        studentYear: String(st.studentYear),
        semester: '1',
        feeHead: heads.TUI01._id,
        amount: 35000,
        paymentDate: daysAgo(12),
        transactionType: 'DEBIT',
        paymentMode: 'RTF',
        proceedingId: completedProc._id,
        paymentConfigId: enggAcc._id,
        depositedToAccount: enggAcc.account_name,
        receiptNumber: `RTF-${st.admissionNumber}`,
        collectedBy: 'demo_approver',
        collectedByName: 'Dr. K. Rama Krishna',
        status: 'active',
        remarks: `RTF Proceeding: ${completedProc.proceedingNumber}`
      }
    );
  }

  // Pending Proceeding
  await upsertOne(
    Proceeding,
    { proceedingNumber: 'PROC/AP/JVD/2026-002', course: 'B.Sc' },
    {
      proceedingNumber: 'PROC/AP/JVD/2026-002',
      proceedingDate: daysAgo(2),
      amount: 28000,
      shareAmount: 14000,
      college: 'Pydah Degree College',
      collegeId: 2,
      course: 'B.Sc',
      courseId: 3,
      caste: 'SC',
      batch: '2025',
      academicYear: '2026-2027',
      feeHead: heads.TUI01._id,
      proceedingNature: 'College Account',
      status: 'Pending',
      transactionsGenerated: false,
      requestedBy: 'demo_accountant',
      requestedByName: 'Padmavathi Devi',
      isActive: true
    }
  );

  // 4. Student Permissions (Caution Deposit / Exam Hall-ticket clearance)
  const permDefs = [
    {
      studentId: '25PCE104',
      studentName: 'Divya Sree Varma',
      grantedBy: 'Dr. K. Rama Krishna',
      remarks: 'Permitted for Mid-1 Exams; balance to be cleared next month',
      validUpto: daysFromNow(30)
    },
    {
      studentId: '25PDC504',
      studentName: 'Vamsi Krishna Das',
      grantedBy: 'demo_admin',
      remarks: 'Temporary lab access granted pending scholarship release',
      validUpto: daysFromNow(15)
    }
  ];
  for (const p of permDefs) {
    await upsertOne(Permission, { studentId: p.studentId, remarks: p.remarks }, p);
  }

  console.log('  - Seeded concessions, overall concessions, RTF proceedings, and permissions');
}

async function seedReminders() {
  console.log('\n[9/9] Seeding Notification Templates, Reminder Rules & Sent Logs...');

  const smsTemplate = await upsertOne(
    NotificationTemplate,
    { name: 'Fee Due Reminder SMS (English)', type: 'SMS' },
    {
      type: 'SMS',
      name: 'Fee Due Reminder SMS (English)',
      templateId: '1107169999999990001',
      senderId: 'PYDAHK',
      body: 'Dear {#var#}, your fee balance of Rs.{#var#} for {#var#} is due on {#var#}. Please pay at the earliest. - Pydah Group',
      isUnicode: false,
      variableMap: [
        { key: 'var_1', index: 1, source: 'student.student_name' },
        { key: 'var_2', index: 2, source: 'computed.total_due' },
        { key: 'var_3', index: 3, source: 'student.course' },
        { key: 'var_4', index: 4, source: 'computed.due_date' }
      ],
      isActive: true
    }
  );

  const emailTemplate = await upsertOne(
    NotificationTemplate,
    { name: 'Fee Due Reminder Email', type: 'EMAIL' },
    {
      type: 'EMAIL',
      name: 'Fee Due Reminder Email',
      subject: 'Fee Payment Reminder - {{student_name}} ({{admission_number}})',
      senderId: 'accounts@pydah.edu.in',
      body: '<p>Dear {{student_name}},</p><p>This is a gentle reminder that an amount of <b>Rs. {{total_due}}</b> is pending for {{academic_year}}.</p><p>Regards,<br/>Pydah Accounts Team</p>',
      variableMap: [
        { key: 'student_name', source: 'student.student_name' },
        { key: 'admission_number', source: 'student.admission_number' },
        { key: 'total_due', source: 'computed.total_due' },
        { key: 'academic_year', source: 'computed.academic_year' }
      ],
      isActive: true
    }
  );

  await upsertOne(
    ReminderConfig,
    { name: 'Academic Term Due Reminder', academicYear: '2026-2027', dueSourceType: 'ACADEMIC' },
    {
      name: 'Academic Term Due Reminder',
      academicYear: '2026-2027',
      dueSourceType: 'ACADEMIC',
      triggerType: 'BEFORE',
      offsets: [7, 3, 1],
      smsTemplateId: smsTemplate._id,
      emailTemplateId: emailTemplate._id,
      smsRecipients: ['student', 'parent'],
      quotas: ['CONV', 'MANG'],
      colleges: ['Pydah College of Engineering', 'Pydah Degree College'],
      isActive: true,
      lastExecutedDate: daysAgo(1)
    }
  );

  await upsertOne(
    ScheduledReminder,
    { college: 'Pydah College of Engineering', type: 'SMS', templateId: smsTemplate._id },
    {
      college: 'Pydah College of Engineering',
      course: 'B.Tech',
      branch: 'CSE',
      batch: '2025',
      templateId: smsTemplate._id,
      scheduledDate: daysFromNow(3),
      status: 'PENDING',
      type: 'SMS',
      createdBy: 'demo_accountant'
    }
  );

  const logTargets = DEMO_STUDENTS.filter((s) => ['UNPAID_LATE', 'UNPAID', 'PARTIAL'].includes(s.feeProfile));
  for (let i = 0; i < logTargets.length; i++) {
    const st = logTargets[i];
    await upsertOne(
      SentReminderLog,
      { studentId: st.admissionNumber, type: 'SMS', templateName: smsTemplate.name },
      {
        studentId: st.admissionNumber,
        studentName: st.studentName,
        college: st.college,
        course: st.course,
        branch: st.branch,
        pinNo: st.pinNo,
        recipient: st.mobile,
        type: 'SMS',
        templateId: smsTemplate._id,
        templateName: smsTemplate.name,
        body: `Dear ${st.studentName}, your fee balance is due. Please pay at the earliest. - Pydah Group`,
        status: i === logTargets.length - 1 ? 'failed' : 'success',
        message: i === logTargets.length - 1 ? 'DND / Unreachable (Demo)' : 'Delivered via BulkSMS (Demo)',
        sentAt: daysAgo(i + 1)
      }
    );
  }

  console.log(`  - Seeded notification templates, reminder rules, scheduled reminders, and ${logTargets.length} sent logs`);
}

// ---------------------------------------------------------------------------
// 6. Main Execution
// ---------------------------------------------------------------------------
async function main() {
  const { mongoUri, dbName, envPath } = loadAndVerifyEnv();
  const isReset = process.argv.includes('--reset');

  console.log('==========================================================');
  console.log(' Pydah Fee Management — Demo MongoDB Seeder');
  console.log('==========================================================');
  console.log(` Env File : ${envPath}`);
  console.log(` Target DB: ${dbName}`);
  console.log(` Mode     : ${isReset ? 'RESET + SEED' : 'IDEMPOTENT UPSERT'}`);
  console.log('==========================================================');

  try {
    await mongoose.connect(mongoUri);
    console.log(`[DB] Connected to MongoDB: ${mongoose.connection.host}/${dbName}`);

    if (isReset) {
      await resetDemoCollections();
    }

    await seedRolesAndUsers();
    const heads = await seedFeeHeadsAndGroups();
    const paymentConfigs = await seedSettingsAndPaymentConfigs(heads);
    await seedLateFeeConfigs(heads);
    const stageFareMap = await seedTransportRoutes();
    const structureMap = await seedFeeStructures(heads);
    await seedStudentFeesAndTransactions(heads, stageFareMap, structureMap, paymentConfigs);
    await seedConcessionsAndProceedings(heads, paymentConfigs);
    await seedReminders();

    console.log('\n[SUCCESS] Demo MongoDB seeding completed cleanly!');
    console.log('Demo Login Password for all seeded users: Demo@1234\n');
    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error('\n[FATAL] Demo seeding failed:', err);
    try { await mongoose.disconnect(); } catch {}
    process.exit(1);
  }
}

main();
