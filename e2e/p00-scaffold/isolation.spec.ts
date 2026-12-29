import { test, expect } from '../support/fixtures.ts';
import { startApi, testDbName } from '../support/api-process.ts';

test('S00-2 isolation: two API processes with their own databases never see each other\'s marker', async ({ request }) => {
  const [a, b] = await Promise.all([startApi(testDbName(`iso-a-${process.pid}`)), startApi(testDbName(`iso-b-${process.pid}`))]);
  try {
    const wrote = await Promise.all([
      request.post(`${a.baseUrl}/__test/markers`, { data: { value: 'marker-a' } }),
      request.post(`${b.baseUrl}/__test/markers`, { data: { value: 'marker-b' } }),
    ]);
    expect(wrote.map((response) => response.status())).toEqual([201, 201]);
    const seenByA = await (await request.get(`${a.baseUrl}/__test/markers`)).json();
    const seenByB = await (await request.get(`${b.baseUrl}/__test/markers`)).json();
    expect(seenByA).toEqual({ markers: ['marker-a'] });
    expect(seenByB).toEqual({ markers: ['marker-b'] });
  } finally {
    await Promise.all([a.stop(), b.stop()]);
  }
});
