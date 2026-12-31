/**
 * The note for a detected payment, from the payee a bank wrote.
 *
 * Banks write payees their own way: "SWIGGY*ORDER", "PYU*Myntra", "ravi.kumar@okaxis",
 * "FRESH FOODS PVT LTD". This makes them readable without guessing: a payee that is
 * only a code ("q99887766@ybl") is kept as it is.
 */

// Payment companies that put their own name in front of the shop's
const GATEWAY = /^(?:pyu|payu|raz|rzp|razorpay|cca|ccavenue|bil|billdesk|ind|sp|sq|easebuzz|cashfree|paytm|phonepe|gpay|upi|pos|ecom|iap|vps|www)\s*[*/-]\s*(?=\S)/i;
const COMPANY = /[\s,]+(?:(?:private|pvt)\.?\s*(?:limited|ltd)?|limited|ltd|llp|inc)\.?$/i;
// Parts of a UPI id that name the payment company, not the person or shop
const ID_NOISE = new Set(['rzp', 'razorpay', 'payu', 'paytm', 'upi', 'bharatpe', 'phonepe', 'gpay', 'cf', 'cashfree', 'easebuzz', 'mab', 'eazypay', 'stk', 'pay', 'ok', 'merchant', 'vyapar', 'online']);
const SHORT_WORDS = new Set(['and', 'of', 'the', 'for', 'to', 'in', 'at']);

function wordCase(word, index) {
  const lower = word.toLowerCase();
  if (index > 0 && SHORT_WORDS.has(lower)) return lower;
  // KFC, HP, DTH: letters that can't be said as a word are initials
  if (/^[a-z]{2,4}$/i.test(word) && !/[aeiouy]/i.test(word)) return word.toUpperCase();
  if (/^(?:atm|emi|sms|upi|irctc)$/i.test(word)) return word.toUpperCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** Capitals or small letters throughout are the bank's style; mixed case is the shop's own. */
const readable = (text) => (text === text.toUpperCase() || text === text.toLowerCase() ? text.split(' ').map(wordCase).join(' ') : text);

function fromUpiId(id) {
  const local = id.split('@')[0];
  // "paytmqr2810...", "q99887766", "9876543210": a code or a phone number, not a name
  if (/\d{4,}/.test(local) || /^q\d/i.test(local)) return id;
  const words = local.split(/[._-]+/).map((w) => w.replace(/\d+$/, '')).filter((w) => w.length > 1 && !ID_NOISE.has(w.toLowerCase()));
  return words.length ? readable(words.join(' ')) : id;
}

/**
 * @param {string} payee - what the bank wrote ("SWIGGY*ORDER")
 * @returns {string} what to call the entry ("Swiggy"), '' when there is no payee
 */
export function tidyPayee(payee) {
  let text = String(payee || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (/^\S+@\S+$/.test(text)) return fromUpiId(text);
  if (/^atm\b/i.test(text)) return 'ATM withdrawal';
  text = text.replace(GATEWAY, '');
  text = (text.split('*')[0] || text).trim();
  text = text.replace(COMPANY, '').replace(/[\s.,&-]+$/, '').trim() || text;
  return readable(text);
}
