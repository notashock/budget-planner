import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { parseMessage, redact, normalizeSender, bankForSender, bankForSms, bankInText, bankForEmail, toMinor } from '../src/capture/parser.js';

const corpus = createRequire(import.meta.url)('./fixtures/capture_corpus.json');
const receivedAt = new Date(corpus.receivedAt);

// ADR 0078: every bank alert in the shared corpus parses to what it says, and non-transactions to null
describe('capture parser corpus', () => {
  for (const c of corpus.cases) {
    it(`${c.sender}: ${c.text.slice(0, 50)}`, () => {
      const got = parseMessage(c.text, { receivedAt });
      if (c.expect === null) return expect(got).toBeNull();
      expect(got).toMatchObject(c.expect);
    });
  }
});

describe('capture parser helpers', () => {
  it('reads Indian DLT sender headers', () => {
    expect(normalizeSender('VM-HDFCBK-S')).toBe('HDFCBK');
    expect(bankForSender('JD-SBIUPI-T').code).toBe('SBI');
    expect(bankForSender('9876543210')).toBeNull();
  });

  it('matches bank email domains and subdomains only', () => {
    expect(bankForEmail('alerts@hdfcbank.net').code).toBe('HDFC');
    expect(bankForEmail('Alerts <credit_cards@alerts.icicibank.com>').code).toBe('ICICI');
    expect(bankForEmail('x@nothdfcbank.net')).toBeNull();
  });

  it('knows the .bank.in domains banks moved to', () => {
    expect(bankForEmail('alerts@hdfcbank.bank.in').code).toBe('HDFC');
    expect(bankForEmail('Axis Bank <alerts@axis.bank.in>').code).toBe('AXIS');
    expect(bankForEmail('x@evil.bank.in')).toBeNull();
  });

  it('finds the bank from the message when the header is new', () => {
    expect(bankForSms('VM-HDFCLT-S', 'Rs.10 debited from HDFC Bank A/c XX1234').code).toBe('HDFC');
    expect(bankForSms('VM-FLPKRT-S', 'Paid by HDFC Bank card XX1234')).toBeNull(); // a shop that names a bank
    expect(bankInText('your SBI Credit Card ending 4321').code).toBe('SBICARD');
    expect(bankInText('from HDFC Bank to Axis Bank')).toBeNull();
  });

  it('converts amounts with integer math', () => {
    expect(toMinor('1,20,000.5')).toBe(12000050);
    expect(toMinor('0.1')).toBe(10);
    expect(toMinor('799')).toBe(79900);
  });

  it('falls back to the received date in India time', () => {
    expect(parseMessage('Rs 100 debited from A/c XX1234', { receivedAt: new Date('2026-12-10T20:00:00Z') }).txnDate).toBe('2026-12-11');
  });

  it('redacts long numbers but keeps the amount and last 4', () => {
    const out = redact('Rs.50000 debited from A/c XX1234 Ref 634512987654 call 18002586161');
    expect(out).toContain('Rs.50000');
    expect(out).toContain('XX1234');
    expect(out).not.toContain('634512987654');
    expect(out).toContain('**********54');
    expect(redact('x'.repeat(300))).toHaveLength(160);
  });
});
