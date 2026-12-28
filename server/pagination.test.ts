import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchAllSupabaseRows } from './store.ts';

function buildDataset(total: number): Array<{ id: string; idx: number }> {
  return Array.from({ length: total }, (_, idx) => ({
    id: `q-${String(idx + 1).padStart(5, '0')}`,
    idx: idx + 1,
  }));
}

test('fetchAllSupabaseRows retrieves all 5,500 rows across multiple 1,000-row pages without gaps or duplicates', async () => {
  const dataset = buildDataset(5500);
  const calls: Array<{ from: number; to: number; withCount: boolean }> = [];

  const rows = await fetchAllSupabaseRows<{ id: string; idx: number }>(
    async (from, to, withCount) => {
      calls.push({ from, to, withCount });
      return {
        data: dataset.slice(from, to + 1),
        count: withCount ? dataset.length : null,
        error: null,
      };
    },
    { pageSize: 1000 }
  );

  assert.equal(rows.length, 5500);
  assert.equal(rows[0].idx, 1);
  assert.equal(rows[999].idx, 1000);
  assert.equal(rows[1000].idx, 1001);
  assert.equal(rows[5499].idx, 5500);
  assert.equal(new Set(rows.map((r) => r.id)).size, 5500);
  assert.equal(calls.length, 6);
  assert.equal(calls[0].withCount, true);
  assert.equal(calls[1].withCount, false);
});

test('fetchAllSupabaseRows keeps fetching past a strict 500-row PostgREST max-rows cap using exact count', async () => {
  const dataset = buildDataset(5200);
  const SERVER_MAX_ROWS = 500;

  const rows = await fetchAllSupabaseRows<{ id: string; idx: number }>(
    async (from, to, withCount) => {
      const cappedTo = Math.min(to, from + SERVER_MAX_ROWS - 1);
      return {
        data: dataset.slice(from, cappedTo + 1),
        count: withCount ? dataset.length : null,
        error: null,
      };
    },
    { pageSize: 1000 }
  );

  assert.equal(rows.length, 5200);
  assert.equal(new Set(rows.map((r) => r.id)).size, 5200);
  assert.equal(rows[5199].idx, 5200);
});

test('fetchAllSupabaseRows handles exact 1,000 rows, 0 rows, and propagates errors', async () => {
  const exact1000 = buildDataset(1000);
  const got1000 = await fetchAllSupabaseRows(async (from, to) => ({
    data: exact1000.slice(from, to + 1),
    count: null,
    error: null,
  }));
  assert.equal(got1000.length, 1000);

  const gotEmpty = await fetchAllSupabaseRows(async () => ({
    data: [],
    count: 0,
    error: null,
  }));
  assert.equal(gotEmpty.length, 0);

  await assert.rejects(
    () =>
      fetchAllSupabaseRows(async () => ({
        data: null,
        error: { message: 'boom' },
      })),
    /boom/
  );
});

test('fetchAllSupabaseRows retrieves 50,000 rows across 50 pages without truncation or duplicates', async () => {
  const TOTAL = 50000;
  const dataset = buildDataset(TOTAL);
  const calls: number[] = [];

  const rows = await fetchAllSupabaseRows<{ id: string; idx: number }>(
    async (from, to, withCount) => {
      calls.push(from);
      return {
        data: dataset.slice(from, to + 1),
        count: withCount ? TOTAL : null,
        error: null,
      };
    },
    { pageSize: 1000 }
  );

  assert.equal(calls.length, 50);
  assert.equal(rows.length, TOTAL);
  assert.equal(rows[0].idx, 1);
  assert.equal(rows[TOTAL - 1].idx, TOTAL);
  assert.equal(new Set(rows.map((r) => r.id)).size, TOTAL);
});

test('fetchAllSupabaseRows throws explicitly instead of silently truncating when maxPages is reached', async () => {
  const dataset = buildDataset(5000);
  await assert.rejects(
    () =>
      fetchAllSupabaseRows(
        async (from, to, withCount) => ({
          data: dataset.slice(from, to + 1),
          count: withCount ? dataset.length : null,
          error: null,
        }),
        { pageSize: 1000, maxPages: 3 }
      ),
    /3000\/5000/
  );
});
