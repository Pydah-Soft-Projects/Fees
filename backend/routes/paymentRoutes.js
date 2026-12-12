const express = require('express');
const axios = require('axios');
const db = require('../config/sqlDb');

const router = express.Router();

const PPG_BASE_URL = process.env.PPG_BASE_URL || 'http://localhost:5000/api/v1';

const getPpgOrigin = () => {
  try {
    return new URL(PPG_BASE_URL).origin;
  } catch {
    return 'http://localhost:5000';
  }
};

/**
 * Expose PPG SDK URL derived from PPG_BASE_URL
 * GET /api/payments/sdk-config
 */
router.get('/sdk-config', (req, res) => {
  const origin = getPpgOrigin();
  res.json({
    success: true,
    origin,
    sdkUrl: `${origin}/sdk/ppg.js`,
  });
});

/**
 * Resolve collegeCode and courseCode from SQL using studentId or college/course names.
 */
async function resolvePpgCollegeAndCourse(studentId, providedCollege, providedCourse) {
  let collegeCode = providedCollege || '';
  let courseCode = providedCourse || '';

  try {
    let studentCollege = providedCollege || '';
    let studentCourse = providedCourse || '';

    if (studentId) {
      const [studentRows] = await db.query(
        'SELECT college, course FROM students WHERE admission_number = ? LIMIT 1',
        [studentId]
      );
      if (studentRows && studentRows.length > 0) {
        studentCollege = studentRows[0].college || studentCollege;
        studentCourse = studentRows[0].course || studentCourse;
      }
    }

    let collegeId = null;
    if (studentCollege) {
      const [collegeRows] = await db.query(
        'SELECT id, code FROM colleges WHERE code = ? OR name = ? LIMIT 1',
        [studentCollege, studentCollege]
      );
      if (collegeRows && collegeRows.length > 0) {
        collegeCode = (collegeRows[0].code || studentCollege).toUpperCase().trim();
        collegeId = collegeRows[0].id;
      }
    }

    if (studentCourse) {
      let courseRows = [];
      if (collegeId) {
        [courseRows] = await db.query(
          'SELECT code FROM courses WHERE (code = ? OR name = ?) AND college_id = ? LIMIT 1',
          [studentCourse, studentCourse, collegeId]
        );
      }
      if (courseRows.length === 0) {
        [courseRows] = await db.query(
          'SELECT code FROM courses WHERE code = ? OR name = ? LIMIT 1',
          [studentCourse, studentCourse]
        );
      }
      if (courseRows && courseRows.length > 0 && courseRows[0].code) {
        courseCode = courseRows[0].code.toUpperCase().trim();
      }
    }
  } catch (err) {
    console.warn('PPG college/course code resolution fallback:', err.message);
  }

  return { collegeCode, courseCode };
}

/**
 * Create a PPG payment order (Server-to-Server)
 * POST /api/payments/create-order
 */
router.post('/create-order', async (req, res) => {
  try {
    const appKey = process.env.PPG_APP_KEY;
    const appSecret = process.env.PPG_APP_SECRET;

    if (!appKey || !appSecret) {
      return res.status(500).json({
        success: false,
        error: 'PPG_APP_KEY or PPG_APP_SECRET is not configured on the server',
      });
    }

    const {
      amountInRupees,
      collegeCode,
      courseCode,
      customerName,
      customerEmail,
      customerPhone,
      studentId,
      description,
      notes,
    } = req.body;

    if (!amountInRupees || Number(amountInRupees) <= 0) {
      return res.status(400).json({
        success: false,
        error: 'Valid amountInRupees is required',
      });
    }

    const resolved = await resolvePpgCollegeAndCourse(studentId, collegeCode, courseCode);

    // Convert Rupees to integer paise
    const amountInPaise = Math.round(Number(amountInRupees) * 100);
    const businessReference = `INV-${Date.now()}`;

    const ppgResponse = await axios.post(
      `${PPG_BASE_URL}/payments`,
      {
        businessReference,
        amount: amountInPaise,
        currency: 'INR',
        description: description || 'Semester Tuition Fee',
        college: resolved.collegeCode,
        course: resolved.courseCode,
        customer: {
          name: customerName,
          email: customerEmail,
          phone: customerPhone,
        },
        notes: {
          studentId: studentId || '',
          ...(notes || {}),
        },
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'X-App-Key': appKey,
          'X-App-Secret': appSecret,
          'X-Idempotency-Key': `idemp-${businessReference}`,
        },
      }
    );

    res.json({
      success: true,
      paymentId: ppgResponse.data.data.paymentId,
      checkoutUrl: ppgResponse.data.data.checkoutUrl,
    });
  } catch (error) {
    const errorDetails = error.response?.data?.error?.message || error.message;
    console.error('PPG Order Creation Error:', errorDetails);
    res.status(error.response?.status || 500).json({
      success: false,
      error: errorDetails,
    });
  }
});

/**
 * Receive PPG Webhook Notifications (S2S Callback)
 * POST /api/payments/webhook
 */
router.post('/webhook', (req, res) => {
  const event = req.body;
  const signature = req.headers['x-ppg-signature'];

  if (!signature) {
    console.warn('PPG Webhook received without x-ppg-signature header');
  }

  if (event?.event === 'payment.succeeded') {
    const { paymentId, businessReference, amount, college, course } = event.data || {};
    console.log(
      `PPG Payment ${paymentId} (${businessReference}) succeeded for ${college?.code || 'N/A'} - ${course?.code || 'N/A'} (amount: ${amount})`
    );
    // TODO: Update database (e.g., mark fee as PAID, issue receipt)
  }

  res.status(200).json({ received: true });
});

module.exports = router;
