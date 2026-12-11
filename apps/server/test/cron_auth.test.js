import { describe, it, expect } from 'vitest';
import { isCronAuthorized } from '../src/utils/cronAuth.js';

describe('cron route authorization', () => {
  it('is closed when CRON_SECRET is not set', () => {
    expect(isCronAuthorized(undefined, undefined)).toBe(false);
    expect(isCronAuthorized('Bearer ', '')).toBe(false);
    expect(isCronAuthorized('Bearer anything', '   ')).toBe(false);
  });

  it('needs the exact bearer secret', () => {
    expect(isCronAuthorized('Bearer s3cret-value', 's3cret-value')).toBe(true);
    expect(isCronAuthorized('Bearer wrong', 's3cret-value')).toBe(false);
    expect(isCronAuthorized('s3cret-value', 's3cret-value')).toBe(false);
    expect(isCronAuthorized(undefined, 's3cret-value')).toBe(false);
  });
});
