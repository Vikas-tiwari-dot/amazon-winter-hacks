// Pure approval policy (no I/O): decides what evidence an approval needs. Deterministic and unit-tested.
import { fixedDecimal } from './intent.js';

export const VOICE_MIN_CONFIDENCE = 0.85;
export const AMOUNT_OPERATIONS = new Set(['ADD_SALE', 'ADD_CREDIT', 'RECORD_REPAYMENT', 'ADD_EXPENSE', 'sale.create', 'credit.create', 'repayment.create', 'expense.create']);

export const POLICY_DEFAULTS = Object.freeze({
  confirmThreshold: 10000, // typed-amount re-confirmation above this (Rs)
  staffTxnLimit: 5000, // STAFF may not post a single transaction above this (0 = no limit)
  voiceApprovalMax: 2000, // voice "haan" may approve up to this (0 = voice approval disabled)
  stepUpThreshold: 100000, // password re-entry at/above this (0 = off)
  creditLimitMode: 'WARN', // WARN | BLOCK
});

const units = (v) => BigInt(fixedDecimal(v, 2).replace('.', ''));
export const gt = (a, b) => units(a) > units(b);
export const gte = (a, b) => units(a) >= units(b);
export const eq = (a, b) => units(a) === units(b);

const deny = (status, code, message, extra, needsTap = false) => ({ ok: false, status, code, message, extra, needsTap });

// Re-evaluated at CONFIRM time with the CURRENT settings; the stricter of stored vs current wins (B2).
export function evaluateApproval({ channel, role, operation, amount, settings, row = {}, evidence = {} }) {
  const s = { ...POLICY_DEFAULTS, ...(settings || {}) };
  const hasAmount = amount !== undefined && amount !== null && amount !== '';

  if (role === 'STAFF' && hasAmount && AMOUNT_OPERATIONS.has(operation) && Number(s.staffTxnLimit) > 0 && gt(amount, String(s.staffTxnLimit))) {
    return deny(403, 'ELEVATED_APPROVAL_REQUIRED', `Staff ke liye ek transaction ki limit ₹${s.staffTxnLimit} hai. Manager ya owner se karwayein.`, { limit: String(s.staffTxnLimit) });
  }

  const extraConfirm = hasAmount && (Boolean(row.requiresExtraConfirm) || gt(amount, String(s.confirmThreshold)));
  const stepUp = hasAmount && Number(s.stepUpThreshold) > 0 && gte(amount, String(s.stepUpThreshold));

  if (channel === 'VOICE') {
    if (!evidence.voice?.isConfirmPhrase) return deny(409, 'AMBIGUOUS_APPROVAL', 'Saaf "haan" bolein ya Confirm button dabayein.', undefined, true);
    const c = evidence.voice.confidence;
    if (typeof c !== 'number' || !Number.isFinite(c) || c < VOICE_MIN_CONFIDENCE) return deny(409, 'VOICE_CONFIDENCE_REQUIRED', 'Awaaz saaf nahi mili. Confirm button dabayein.', undefined, true);
    if (hasAmount && (Number(s.voiceApprovalMax) <= 0 || gt(amount, String(s.voiceApprovalMax)))) return deny(409, 'VOICE_CAP_EXCEEDED', `Itni badi raqam voice se confirm nahi hogi (limit ₹${s.voiceApprovalMax}). Confirm button dabayein.`, { voiceApprovalMax: String(s.voiceApprovalMax) }, true);
    if (extraConfirm) return deny(409, 'EXTRA_CONFIRM_REQUIRED', 'Badi raqam hai. Amount dobara likhkar Confirm button dabayein.', { amount }, true);
    if (stepUp) return deny(403, 'STEP_UP_REQUIRED', 'Bahut badi raqam hai. Password daalkar Confirm button dabayein.', { stepUp: true }, true);
    if (row.duplicateWarning && !evidence.acknowledgeDuplicate) return deny(409, 'DUPLICATE_WARNING', 'Ye pehle jaisa hi lag raha hai. Button se confirm karein.', { acknowledgeRequired: true }, true);
    return { ok: true, extraConfirm, stepUp };
  }

  if (extraConfirm && !(evidence.confirmAmount !== undefined && evidence.confirmAmount !== null && /^\s*[\d.,]+\s*$/.test(String(evidence.confirmAmount)) && eq(String(evidence.confirmAmount).replaceAll(',', ''), amount))) {
    return deny(409, 'EXTRA_CONFIRM_REQUIRED', `₹${amount} badi raqam hai (limit ₹${s.confirmThreshold}). Amount dobara likhkar confirm karein.`, { amount, threshold: String(s.confirmThreshold) });
  }
  if (stepUp && !evidence.stepUpVerified) {
    return deny(403, evidence.stepUpAttempted ? 'STEP_UP_FAILED' : 'STEP_UP_REQUIRED', 'Bahut badi raqam hai. Password dobara daalkar confirm karein.', { stepUp: true });
  }
  if (row.duplicateWarning && !evidence.acknowledgeDuplicate) return deny(409, 'DUPLICATE_WARNING', 'Ye pehle jaisa hi lag raha hai. Phir bhi confirm karein?', { acknowledgeRequired: true });
  return { ok: true, extraConfirm, stepUp };
}

export const requiresStepUp = (settings, amount) => {
  const s = { ...POLICY_DEFAULTS, ...(settings || {}) };
  return Number(s.stepUpThreshold) > 0 && amount !== undefined && amount !== null && gte(amount, String(s.stepUpThreshold));
};
