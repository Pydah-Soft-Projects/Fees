const path = require('path');
const Module = require('module');

// Allow frontend JSX templates (required by print.service.js) to resolve React from backend/node_modules
const backendNodeModules = path.resolve(__dirname, 'node_modules');
if (!Module.globalPaths.includes(backendNodeModules)) {
  Module.globalPaths.push(backendNodeModules);
}

const express = require('express');
const dotenv = require('dotenv');

const envFile = process.env.ENV_FILE || '.env';
dotenv.config({ path: path.resolve(__dirname, envFile) });

const cors = require('cors');
const connectDB = require('./config/db');
const { connectHostelDB } = require('./config/dbHostel');
const { connectTransportDB } = require('./config/dbTransport');
const { connectEmployeeDB } = require('./config/dbEmployee'); // [NEW]
const sqlPool = require('./config/sqlDb');
const admissionsPool = require('./config/admissionsDb');


connectDB();
connectHostelDB();
connectTransportDB();
connectEmployeeDB(); // [NEW]

const probeSqlPool = (pool, fallbackLabel) => {
  const label = pool?.dbLabel || fallbackLabel;
  const configuredName = pool?.dbName || process.env.DB_NAME || fallbackLabel;
  if (!pool?.isConfigured) {
    console.warn(`MySQL Skipped → ${configuredName} (${label}) — not configured`);
    return;
  }
  Promise.resolve()
    .then(() => pool.query('SELECT DATABASE() AS db_name'))
    .then(([rows]) => {
      const dbName = rows?.[0]?.db_name || configuredName;
      console.log(`MySQL Connected → ${dbName} (${label})`);
      if (label === 'student') {
        const { syncFeeStructureNamesWithSql } = require('./services/feeStructureSyncService');
        syncFeeStructureNamesWithSql().catch(err => console.error('[Startup Name Sync] Failed:', err));
      }
    })
    .catch(err => {
      console.error(`MySQL Connection Failed [${configuredName}] (${label}):`, err?.message || err);
    });
};

probeSqlPool(sqlPool, 'student');
probeSqlPool(admissionsPool, 'admissions');

const { verifyS3Connection } = require('./utils/s3Upload');
verifyS3Connection();

const { initScheduler } = require('./services/scheduler');
initScheduler().catch((err) => {
  console.error('[Scheduler] initScheduler failed (server continues without cron):', err?.message || err);
  if (err?.stack) console.error(err.stack);
});

// Keep the process alive if a background/async task fails outside Express handlers
process.on('unhandledRejection', (reason) => {
  console.error('[Process] Unhandled promise rejection (non-fatal):', reason?.message || reason);
  if (reason?.stack) console.error(reason.stack);
});
process.on('uncaughtException', (err) => {
  console.error('[Process] Uncaught exception (logged; process kept alive):', err?.message || err);
  if (err?.stack) console.error(err.stack);
});

const app = express();

// Security Hardening: Disable Express fingerprinting
app.disable('x-powered-by');

// Security Headers Middleware (CSP, X-Frame-Options, X-Content-Type-Options, etc.)
const securityHeaders = require('./middleware/securityHeaders');
app.use(securityHeaders);

// Middleware
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(cors());

app.get('/', (req, res) => {
  res.json({ status: 'active', message: 'Pydah Fee Management API' });
});

app.get('/api', (req, res) => {
  res.json({ message: 'API is running' });
});

const { protect } = require('./middleware/authMiddleware');
const { authorize } = require('./middleware/authorizeMiddleware');

// Public auth routes
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/auth', require('./routes/authRoutes'));

// Public sync routes (protected by sync secret, not user JWT)
app.use('/api/sync', require('./routes/syncRoutes'));

// Public receipt verification endpoint (NO auth/JWT required)
app.use('/api/public/transactions', require('./routes/publicTransactionRoutes'));

// Pydah Payment Gateway (PPG) order creation & S2S webhook
app.use('/api/payments', require('./routes/paymentRoutes'));

// Secure Internal Print API (utilizes custom print token authentication)
app.use('/api/print', require('./routes/print.routes'));

// All other API routes require authentication + authorization
const protectedApi = express.Router();
protectedApi.use(protect);
protectedApi.use(authorize);

protectedApi.use('/fee-heads', require('./routes/feeRoutes'));
protectedApi.use('/fee-groups', require('./routes/feeGroupRoutes'));
protectedApi.use('/students', require('./routes/studentRoutes'));
protectedApi.use('/campuses', require('./routes/campusRoutes'));
protectedApi.use('/fee-structures', require('./routes/feeStructureRoutes'));
protectedApi.use('/transactions', require('./routes/transactionRoutes'));
protectedApi.use('/users', require('./routes/userRoutes'));
protectedApi.use('/roles', require('./routes/roleRoutes'));
protectedApi.use('/reports', require('./routes/reportRoutes'));
protectedApi.use('/transport', require('./routes/transportRoutes'));
protectedApi.use('/hostels', require('./routes/hostelRoutes'));
protectedApi.use('/payment-config', require('./routes/paymentConfigRoutes'));
protectedApi.use('/reminders', require('./routes/reminderRoutes'));
protectedApi.use('/academic-calendar', require('./routes/academicCalendarRoutes'));
protectedApi.use('/bulk-fee', require('./routes/bulkFeeRoutes'));
protectedApi.use('/concessions', require('./routes/concessionRoutes'));
protectedApi.use('/permissions', require('./routes/permissionRoutes'));
protectedApi.use('/employees', require('./routes/employeeRoutes'));
protectedApi.use('/settings', require('./routes/settingRoutes'));
protectedApi.use('/late-fees', require('./routes/lateFeeRoutes'));
protectedApi.use('/proceedings', require('./routes/proceedingRoutes'));
protectedApi.use('/concession-approvers', require('./routes/approverRoutes'));
protectedApi.use('/overall-concessions', require('./routes/overallConcessionRoutes'));
protectedApi.use('/admissions', require('./routes/admissionsRoutes'));
protectedApi.use('/tally', require('./routes/tallyRoutes'));

app.use('/api', protectedApi);

// SSE route is mounted OUTSIDE of protectedApi because EventSource (browser)
// cannot send custom Authorization headers. The SSE route validates the token
// itself via the ?token= query parameter.
app.use('/api/sse', require('./routes/sseRoutes'));


const PORT = process.env.PORT || 5000;

app.listen(PORT, () => console.log(`Server started on port ${PORT}`));
