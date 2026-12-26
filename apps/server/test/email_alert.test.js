import { describe, it, expect } from 'vitest';
import { detectionFromEmail, htmlToText, verifiedBank } from '../src/capture/emailAlert.js';
import { gmailMessage } from './helpers/gmailMessage.js';

// Synthetic alerts in the banks' usual wording (no real messages)
const read = (over) => detectionFromEmail(gmailMessage(over));

describe('Bank email -> detection (ADR 0094)', () => {
  it('reads a UPI debit, past the safety advice that follows it', () => {
    expect(read({
      text: 'Dear Customer,\n\nRs.450.00 has been debited from account 1234 to VPA swiggy@ybl SWIGGY LIMITED on 25-12-26.\nYour UPI transaction reference number is 634512987654.\n\nIf you did not authorize this transaction, please report it immediately. Never share your OTP. See our latest offers.'
    })).toMatchObject({
      source: 'gmail', bankCode: 'HDFC', direction: 'debit', amount: 45000, currency: 'INR', last4: '1234',
      instrument: 'account', reference: '634512987654', counterparty: 'SWIGGY LIMITED', txnDate: '2026-12-25'
    });
  });

  it('reads an HTML-only card alert with a month-first date, and not the credit limit', () => {
    expect(read({
      from: 'ICICI Bank <credit_cards@icicibank.com>', domain: 'icicibank.com', subject: 'Transaction alert for your ICICI Bank Credit Card',
      html: '<html><head><style>.a{color:red}</style></head><body><p>Dear Customer,</p><p>Your ICICI Bank Credit Card XX5678 has been used for a transaction of INR&nbsp;1,299.00 on Dec 24, 2026 at 03:12:45. Info: AMAZON.</p><p>The Available Credit Limit on your card is INR 1,00,000.00.</p><p>In case you have not done this transaction, call us.</p></body></html>'
    })).toMatchObject({ bankCode: 'ICICI', direction: 'debit', amount: 129900, last4: '5678', instrument: 'card', counterparty: 'AMAZON', txnDate: '2026-12-24' });
  });

  it('reads a payment laid out as a table', () => {
    expect(read({
      from: 'alerts@axisbank.com', domain: 'axisbank.com', subject: 'INR 500 was debited from your A/c no. XX9012',
      html: '<table><tr><td>Transaction Amount:</td><td>INR 500</td></tr><tr><td>Merchant Name:</td><td>BLUE TOKAI</td></tr><tr><td>Axis Bank Credit Card No.</td><td>XX9012</td></tr></table><p>Regards,<br>Axis Bank</p>'
    })).toMatchObject({ bankCode: 'AXIS', direction: 'debit', amount: 50000, last4: '9012', counterparty: 'BLUE TOKAI' });
  });

  it('reads a credit', () => {
    expect(read({ text: 'Rs. 2,000.00 is successfully credited to your account **1234 by VPA ravi@okaxis RAVI K on 25-12-26. Your UPI transaction reference number is 634500001111.' }))
      .toMatchObject({ direction: 'credit', amount: 200000, last4: '1234', reference: '634500001111' });
  });

  it.each([
    ['a one-time password', { subject: 'Your code', text: 'OTP is 123456 for a transaction of Rs 500.00 at AMAZON on card ending 1234.' }],
    ['an OTP named only in the subject', { subject: 'OTP for your transaction', text: 'Use 123456. Transaction of Rs 500.00 at AMAZON on card ending 1234.' }],
    ['a statement', { subject: 'Your credit card statement', text: 'Payment of Rs 5,000.00 received on card ending 1234. Total due Rs 0.' }],
    ['an advert with an amount', { subject: 'Hello', text: 'Get Rs 500 added to your wallet when you have spent Rs 5,000 this month.' }],
    ['a declined payment', { subject: 'Alert', text: 'Transaction of Rs 500.00 on card ending 1234 was declined.' }],
    ['a coming mandate', { subject: 'Alert', text: 'Rs 499.00 will be debited from account 1234 on 28-12-26 for NETFLIX.' }]
  ])('skips %s', (_what, over) => {
    expect(read(over)).toBeNull();
  });

  it('leaves attachments alone', () => {
    const message = gmailMessage({ text: 'See attached.' });
    message.payload.parts.push({ mimeType: 'text/plain', filename: 'statement.txt', body: { data: Buffer.from('Rs 5.00 debited from account 1234').toString('base64url') } });
    expect(detectionFromEmail(message)).toBeNull();
  });

  it('masks long numbers in the kept snippet', () => {
    const { snippet } = read({ text: 'Rs.450.00 has been debited from account 1234 to VPA a@ybl SHOP on 25-12-26. Your UPI transaction reference number is 634512987654.' });
    expect(snippet).not.toContain('634512987654');
    expect(snippet.length).toBeLessThanOrEqual(160);
  });

  it('decodes entities without breaking on bad ones', () => {
    expect(htmlToText('&#8377;500 &amp; &#99999999; &bogus; <b>x</b>')).toContain('\u20b9500 &');
  });
});

describe('Who really sent it', () => {
  const bank = (over) => verifiedBank(gmailMessage({ text: 'x', ...over }).payload)?.code ?? null;

  it('accepts a bank domain that signed the message', () => {
    expect(bank({})).toBe('HDFC');
    expect(bank({ from: 'alerts@mail.hdfcbank.net', auth: 'mx.google.com; dkim=pass header.i=@hdfcbank.net header.s=a; spf=none' })).toBe('HDFC');
  });

  it.each([
    ['no check at all', { auth: null }],
    ['a failed check', { auth: 'mx.google.com; dkim=fail header.i=@hdfcbank.net; dmarc=fail header.from=hdfcbank.net' }],
    ['a signature by someone else', { auth: 'mx.google.com; dkim=pass header.i=@evil.com; dmarc=fail header.from=hdfcbank.net' }],
    ['a lookalike domain', { from: 'alerts@hdfcbank.net.evil.com', auth: 'mx.google.com; dkim=pass header.i=@hdfcbank.net.evil.com' }],
    ['the bank only in the display name', { from: '"alerts@hdfcbank.net" <x@evil.com>', auth: 'mx.google.com; dkim=pass header.i=@evil.com' }],
    ['a check result the sender wrote', { auth: 'evil.com; dkim=pass header.i=@hdfcbank.net' }],
    ['a pass hidden in a quoted sender', { auth: 'mx.google.com; spf=pass (google.com: domain of "a; dkim=pass header.i=@hdfcbank.net"@evil.com designates) smtp.mailfrom="b; dkim=pass header.i=@hdfcbank.net"@evil.com' }]
  ])('refuses %s', (_what, over) => {
    expect(bank(over)).toBeNull();
  });

  it('reads only the topmost result: a second one came with the message', () => {
    const { payload } = gmailMessage({ text: 'x', auth: 'mx.google.com; dkim=fail header.i=@hdfcbank.net' });
    payload.headers.push({ name: 'Authentication-Results', value: 'mx.google.com; dkim=pass header.i=@hdfcbank.net' });
    expect(verifiedBank(payload)).toBeNull();
  });
});
