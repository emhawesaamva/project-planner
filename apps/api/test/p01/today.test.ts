import { afterAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.ts';
import { fixedClock, todayIn } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const base = { PP_PUBLIC_BASE_URL: 'http://127.0.0.1:3100', PP_MONGODB_URI: 'mongodb://127.0.0.1:27017/', PP_SESSION_SECRET: 's'.repeat(48) };

describe('today', () => {
  it('P01-AC-27 [unit] "today" is the calendar day in settings.timezone from PP_TEST_NOW; 23:30 America/New_York on 2026-12-04 is 2026-12-04 although it is 04:30Z on the 5th', async () => {
    const env = loadEnv({ ...base, NODE_ENV: 'test', PP_TEST_NOW: '2026-12-05T04:30:00Z' });
    expect(env.testNow?.toISOString()).toBe('2026-12-05T04:30:00.000Z');
    expect(todayIn('America/New_York', env.testNow as Date)).toBe('2026-12-04');
    expect(todayIn('UTC', env.testNow as Date)).toBe('2026-12-05');

    // through the service layer: the zone comes from the settings document, the default zone until one exists
    const db = await createTestDb('today');
    const services = createServices({ db, clock: fixedClock(env.testNow as Date) });
    expect(await services.today()).toBe('2026-12-04');
    await db.collection('settings').insertOne({ _id: 'settings' as never, timezone: 'Pacific/Auckland' });
    const later = createServices({ db, clock: fixedClock(env.testNow as Date) });
    expect(await later.today()).toBe('2026-12-05');

    // the instant never moves a calendar day across a DST change or the date line by itself
    expect(todayIn('America/New_York', new Date('2026-03-08T06:59:59Z'))).toBe('2026-03-08');
    expect(todayIn('America/New_York', new Date('2026-03-08T04:59:59Z'))).toBe('2026-03-07');

    // PP_TEST_NOW is honoured only when NODE_ENV=test
    expect(loadEnv({ ...base, NODE_ENV: 'development', PP_TEST_NOW: '2026-12-05T04:30:00Z' }).testNow).toBeNull();
  });
});
