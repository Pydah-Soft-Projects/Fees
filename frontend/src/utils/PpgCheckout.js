/**
 * Utility to handle Pydah Payment Gateway (PPG) in-page checkout
 */
import api from '../lib/api';

const loadScript = (src) =>
  new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (window.PPG && typeof window.PPG.openCheckout === 'function') {
        resolve();
        return;
      }
      existing.remove();
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load PPG SDK from ${src}`));
    document.head.appendChild(script);
  });

const ensurePpgSdkLoaded = async () => {
  if (window.PPG && typeof window.PPG.openCheckout === 'function') {
    return;
  }

  let sdkUrl = import.meta.env.VITE_PPG_URL
    ? `${import.meta.env.VITE_PPG_URL.replace(/\/$/, '')}/sdk/ppg.js`
    : 'https://ppg-backend.pydah.edu.in/sdk/ppg.js';

  try {
    const cfgRes = await api.get('/payments/sdk-config');
    if (cfgRes.data?.sdkUrl) {
      sdkUrl = cfgRes.data.sdkUrl;
    }
  } catch {
    // Fallback to default sdkUrl
  }

  await loadScript(sdkUrl);

  if (!window.PPG || typeof window.PPG.openCheckout !== 'function') {
    throw new Error(`PPG SDK loaded from ${sdkUrl}, but window.PPG.openCheckout is unavailable.`);
  }
};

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
  try {
    await ensurePpgSdkLoaded();
  } catch (sdkErr) {
    const error = new Error(
      `${sdkErr.message}. Ensure the PPG server is running and PPG_BASE_URL is configured.`
    );
    if (onFailure) onFailure(error);
    else alert(error.message);
    return;
  }

  let data;
  try {
    const res = await api.post('/payments/create-order', {
      amountInRupees,
      collegeCode,
      courseCode,
      customerName,
      customerEmail,
      customerPhone,
      studentId,
      description,
      notes,
    });
    data = res.data;
  } catch (err) {
    const msg = err.response?.data?.error || err.response?.data?.message || err.message || 'Unable to initiate payment';
    const error = new Error(msg);
    if (onFailure) onFailure(error);
    else alert('Unable to initiate payment: ' + error.message);
    return;
  }

  if (!data?.success || !data?.checkoutUrl) {
    const error = new Error(data?.error || 'Unable to initiate payment');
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
