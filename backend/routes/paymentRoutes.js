const express = require('express');
const axios = require('axios');

const router = express.Router();

const PPG_BASE_URL = process.env.PPG_BASE_URL || 'http://localhost:5000/api/v1';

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
        college: collegeCode,
        course: courseCode,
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
