const express = require('express');
const router = express.Router();
const Transaction = require('../models/Transaction');
const db = require('../config/sqlDb');
const { getNextReceiptNumber } = require('../controllers/transactionController');

// @desc    Get Next Receipt Number for external systems (e.g. Admission, Hostel, Transport)
// @route   POST /api/public/transactions/next-receipt
// @route   GET  /api/public/transactions/next-receipt
router.route('/next-receipt')
  .get(getNextReceiptNumber)
  .post(getNextReceiptNumber);

// @desc    Get Receipt Details by Receipt Number (Public verification endpoint)
// @route   GET /api/public/transactions/receipt?receiptNumber=...
// @route   GET /api/public/transactions/receipt/:receiptNumber
const verifyReceiptHandler = async (req, res) => {
  try {
    const rawReceipt = req.query.receiptNumber || req.params.receiptNumber || '';
    const receiptNumber = decodeURIComponent(String(rawReceipt)).trim();
    if (!receiptNumber) {
      return res.status(400).json({ message: 'Receipt number is required' });
    }

    // Find all active transactions sharing this receipt number (excluding transferred out items)
    let transactions = await Transaction.find({ receiptNumber, status: { $ne: 'transferred' } })
      .populate('feeHead', 'name')
      .sort({ createdAt: 1 });

    if (!transactions || transactions.length === 0) {
      transactions = await Transaction.find({ receiptNumber })
        .populate('feeHead', 'name')
        .sort({ createdAt: 1 });
    }

    if (!transactions || transactions.length === 0) {
      return res.status(404).json({ message: 'Receipt not found or invalid receipt number' });
    }

    const primary = transactions[0];

    // Find student details from MySQL using the studentId (admission_number) from transaction
    let student = null;
    try {
      const [rows] = await db.query(`SELECT * FROM students WHERE admission_number = ?`, [primary.studentId]);
      if (rows.length > 0) {
        student = rows[0];
      }
    } catch (sqlErr) {
      console.error('SQL error fetching student for public verification:', sqlErr);
    }

    res.json({
      receiptNumber,
      createdAt: primary.createdAt,
      paymentMode: primary.paymentMode,
      collectedByName: primary.collectedByName,
      studentId: primary.studentId,
      studentName: primary.studentName,
      student: student, // Detailed student info from SQL
      transactions: transactions
    });
  } catch (error) {
    console.error('Error verifying receipt:', error);
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

router.get('/receipt', verifyReceiptHandler);
router.get('/receipt/:receiptNumber(*)', verifyReceiptHandler);

module.exports = router;
