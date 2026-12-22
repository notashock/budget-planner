import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { SalaryCycleJob } from '../src/services/salaryCycleJob.js';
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

describe('GET /api/cron/salary-cycle', () => {
  const previous = process.env.CRON_SECRET;
  afterEach(() => {
    vi.restoreAllMocks();
    if (previous === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = previous;
  });

  it('runs for the scheduler, which is not a signed-in user, and for nobody else', async () => {
    process.env.CRON_SECRET = 's3cret-value';
    const run = vi.spyOn(SalaryCycleJob, 'runJob').mockResolvedValue();
    const app = createApp();

    const refused = await request(app).get('/api/cron/salary-cycle').set('Authorization', 'Bearer wrong');
    expect(refused.status).toBe(401);
    expect(run).not.toHaveBeenCalled();

    const ok = await request(app).get('/api/cron/salary-cycle').set('Authorization', 'Bearer s3cret-value');
    expect(ok.status).toBe(200);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
