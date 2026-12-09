/**
 * Utility to handle Pydah Payment Gateway (PPG) in-page checkout
 */

export const initiatePpgPayment = async ({
  amountInRupees,
  collegeCode,
  courseCode,
  customerName,
  customerEmail,
  customerPhone,
  studentId,
  description,
  notes,
  onSuccess,
  onFailure,
  onClose,
}) => {
  if (!window.PPG || typeof window.PPG.openCheckout !== 'function') {
    const error = new Error('PPG SDK is not loaded. Ensure ppg.js is accessible.');
    if (onFailure) onFailure(error);
    else alert(error.message);
    return;
  }

  const res = await fetch('/api/payments/create-order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amountInRupees,
      collegeCode,
      courseCode,
      customerName,
      customerEmail,
      customerPhone,
      studentId,
      description,
      notes,
    }),
  });

  const data = await res.json();
  if (!data.success) {
    const error = new Error(data.error || 'Unable to initiate payment');
    if (onFailure) onFailure(error);
    else alert('Unable to initiate payment: ' + error.message);
    return;
  }

  window.PPG.openCheckout({
    checkoutUrl: data.checkoutUrl,
    onSuccess: (result) => {
      if (onSuccess) onSuccess(result);
    },
    onFailure: (error) => {
      if (onFailure) onFailure(error);
      else alert('Payment failed: ' + (error?.message || 'Transaction declined'));
    },
    onClose: () => {
      if (onClose) onClose();
    },
  });
};
