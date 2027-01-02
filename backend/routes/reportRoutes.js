const express = require('express');
const router = express.Router();
const { getTransactionReports, getDueReports, getCollegeDuesSummary, getDashboardStats, getSettlementReport } = require('../controllers/reportsController');

router.get('/transactions', getTransactionReports);
router.get('/dues', getDueReports);
router.get('/college-dues-summary', getCollegeDuesSummary);
router.get('/dashboard-stats', getDashboardStats);
router.get('/settlements', getSettlementReport);

module.exports = router;
