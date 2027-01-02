import { bankForEmail, parseMessage, redact } from './parser.js';

// Reads one Gmail message as a bank alert (ADR 0105). An email wraps the alert in greetings,
// safety advice and adverts, so this finds the alert's own text, puts its wording in the shape
// the shared rules (parser.js) know from SMS, and lets those rules decide.

const MAX_BODY = 200_000;
const MAX_ALERT = 1500;
const MONTH = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';

// Where the alert ends and the bank's standing text begins. That text names OTPs, offers and
// due dates, which would make the rules turn a real payment away.
const FOOTER = /\b(?:if (?:you (?:did not|didn't|have not|haven't)|not (?:you|done)|this (?:transaction|payment|was not))|in case (?:you have not|this)|not (?:you|done by you)\s*\?|never share|(?:do not|don't) share|please do not reply|(?:warm |best |kind )?regards\b|sincerely\b|yours faithfully|disclaimer|this is (?:a|an) (?:system|auto)|for (?:any )?(?:queries|assistance|more details)|to report|terms (?:and|&) conditions)/i;
const NOT_AN_ALERT = /\b(?:otp|one[- ]time password|e-?statement|statement|offers?|vouchers?|rewards?|due|reminder|e-?mandate|request|declined|failed|unsuccessful)\b/i;
const ADVERT = /\b(?:get|claim|win|unlock(?:ed)?) (?:an? |your )?(?:[\w.]+ ){0,2}(?:gift )?voucher\b/i;
// A card bill payment names the card in words only: "received payment of INR 500 on your Pixel Play credit card"
const CARD_RECEIPT = /\breceived (?:a |your )?payment\b|\bpayment of [^.]{0,40}(?:\.\d{2})?[^.]{0,40}\breceived\b/i;
const SENDER_LABEL = /\bsender\s*:\s*([^\n(:]{2,60}?)(?=\s*(?:\(|\n|\b[a-z]\.\s|$))/i;
const PAYEE_LABEL = /(?:^|\n)\s*(?:(?:from )?merchant(?: name)?|paid to|payee(?: name)?|beneficiary(?: name)?)\s*:\s*([^\n]{2,60})/i;

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: "'", lsquo: "'", ndash: '-', mdash: '-' };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, name) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
  });
}

export function htmlToText(html) {
  return decodeEntities(
    String(html || '')
      .slice(0, MAX_BODY)
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<(?:br|\/p|\/div|\/tr|\/td|\/th|\/li|\/h\d)\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, ' ')
  );
}

/** The message's own text parts, plain first. Attachments (statements) are left alone. */
function bodyTexts(payload) {
  const plain = [];
  const html = [];
  const walk = (part) => {
    if (!part) return;
    if (!part.filename && part.body?.data) {
      const text = Buffer.from(part.body.data, 'base64url').toString('utf8');
      if (part.mimeType === 'text/plain') plain.push(text.slice(0, MAX_BODY));
      if (part.mimeType === 'text/html') html.push(htmlToText(text));
    }
    (part.parts || []).forEach(walk);
  };
  walk(payload);
  return [plain.join('\n'), html.join('\n')].filter((t) => t.trim());
}

const headerValues = (payload, name) =>
  (payload?.headers || []).filter((h) => String(h.name).toLowerCase() === name).map((h) => String(h.value));

/**
 * The bank that really sent this message, or null. Anyone can write a bank's address in From,
 * so Gmail's own check has to say that the bank's domain signed it. Only the topmost result is
 * read (Gmail adds its own on top; the sender could have put more below). Quoted text and
 * comments are dropped first, because the sender controls what is in them.
 */
export function verifiedBank(payload) {
  const from = headerValues(payload, 'from')[0] || '';
  const address = /<([^<>]*)>\s*$/.exec(from)?.[1] ?? from.trim();
  const bank = bankForEmail(address);
  if (!bank) return null;

  let results = headerValues(payload, 'authentication-results')[0] || '';
  results = results.replace(/"(?:[^"\\]|\\.)*"/g, '');
  for (let before = null; before !== results;) {
    before = results;
    results = results.replace(/\([^()]*\)/g, '');
  }
  const [server, ...checks] = results.split(';').map((c) => c.trim());
  if (server !== 'mx.google.com') return null;
  const signed = checks.some((check) => {
    const domain = /^dmarc=pass\b.*?\bheader\.from=([\w.-]+)/is.exec(check)?.[1]
      ?? /^dkim=pass\b.*?\bheader\.[id]=(?:[^\s@]*@)?([\w.-]+)/is.exec(check)?.[1];
    return domain && bankForEmail(`x@${domain}`)?.code === bank.code;
  });
  return signed ? bank : null;
}

/** Email wording -> the SMS wording the shared rules read. */
function likeSms(text) {
  return text
    .replace(/\s+/g, ' ')
    .replace(new RegExp(`\\b${MONTH}\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})\\b`, 'gi'), '$2 $1 $3')
    .replace(new RegExp(`\\b(\\d{1,2}) ${MONTH},? (\\d{4})\\b`, 'gi'), '$1 $2 $3')
    .replace(/\b(?:upi\s+)?(?:transaction\s+)?ref(?:erence)?\.?\s*(?:no\.?|number|id)?\s*(?:is\b)?[\s:.-]*(?=\d{6})/gi, 'Ref ')
    .replace(/\bhas an? (debit|credit)\b/gi, 'has been $1ed')
    .trim();
}

function readAlert(text, receivedAt) {
  const end = text.search(FOOTER);
  const body = likeSms((end > 0 ? text.slice(0, end) : text)).slice(0, MAX_ALERT);
  const found = parseMessage(body, { receivedAt });
  if (!found || ADVERT.test(body)) return null;
  // An alert names the account or card, or the payment's reference. An advert names neither.
  const receipt = found.instrument === 'card' && found.direction === 'credit' && CARD_RECEIPT.test(body);
  if (!found.last4 && !found.reference && !receipt) return null;
  // "merchant@ybl MERCHANT NAME": the name reads better than the UPI id
  const counterparty = PAYEE_LABEL.exec(text)?.[1].trim() || (found.direction === 'credit' && SENDER_LABEL.exec(text)?.[1].trim()) || found.counterparty.replace(/^\S+@\S+\s+(?=\S)/, '');
  return { ...found, counterparty, snippet: redact(body) };
}

/**
 * One Gmail message (users.messages.get, format=full) as a detection, or null when it is
 * not a completed payment from a known bank.
 */
export function detectionFromEmail(message) {
  const bank = verifiedBank(message?.payload);
  if (!bank) return null;
  if (NOT_AN_ALERT.test(headerValues(message.payload, 'subject')[0] || '')) return null;
  const receivedAt = new Date(Number(message.internalDate));
  if (Number.isNaN(receivedAt.getTime())) return null;
  for (const text of bodyTexts(message.payload)) {
    const found = readAlert(text, receivedAt);
    if (!found) continue;
    const { direction, amount, currency, last4, instrument, reference, counterparty, txnDate, balanceAfter, otherLast4, isTransfer, snippet } = found;
    return {
      source: 'gmail', bankCode: bank.code, receivedAt: receivedAt.toISOString(),
      direction, amount, currency, last4, instrument, reference, counterparty, txnDate, balanceAfter, otherLast4, isTransfer, snippet
    };
  }
  return null;
}
