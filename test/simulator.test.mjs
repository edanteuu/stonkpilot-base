/**
 * Unit tests for the simulator math + agent allocation builder.
 * Run: node --test test/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocateAmount } from '../lib/simulate.mjs';
import { buildAllocation, scoreToken, categorize } from '../agent/run-agent.mjs';

const ALLOC = [
  { symbol: 'MSTRc', name: 'Strategy Inc.', contract_address: '0x1', pct: 20.86 },
  { symbol: 'NFLXc', name: 'Netflix Inc', contract_address: '0x2', pct: 20.51 },
  { symbol: 'HIMSc', name: 'Hims & Hers Health, Inc.', contract_address: '0x3', pct: 19.69 },
  { symbol: 'CRCLc', name: 'Circle Internet Group', contract_address: '0x4', pct: 19.54 },
  { symbol: 'HOODc', name: 'Robinhood Markets, Inc.', contract_address: '0x5', pct: 19.4 },
];

test('allocateAmount sums exactly to the input amount', () => {
  for (const amount of [1000, 100, 33.33, 1, 999999.99, 0.01]) {
    const rows = allocateAmount(ALLOC, amount);
    const cents = rows.reduce((a, r) => a + r.cents, 0);
    assert.equal(cents, Math.round(amount * 100), `amount ${amount}`);
  }
});

test('allocateAmount applies percentages within one cent', () => {
  const rows = allocateAmount(ALLOC, 1000);
  for (const r of rows) {
    assert.ok(Math.abs(r.dollars - 1000 * r.pct / 100) <= 0.01, `${r.symbol} ${r.dollars}`);
  }
});

test('allocateAmount rejects bad input', () => {
  assert.throws(() => allocateAmount(ALLOC, 0));
  assert.throws(() => allocateAmount(ALLOC, -5));
  assert.throws(() => allocateAmount([{ symbol: 'X', pct: 50 }], 100));
});

test('buildAllocation respects cap/floor and sums to 100', () => {
  const picks = [95, 93, 89, 89, 88].map((s, i) => ({
    symbol: 'T' + i, name: 'Token ' + i, contract_address: '0x' + i, score: { total: s },
  }));
  const alloc = buildAllocation(picks, { cap: 30, floor: 8 });
  const sum = alloc.reduce((a, r) => a + r.pct, 0);
  assert.ok(Math.abs(sum - 100) < 0.001, `sum ${sum}`);
  for (const r of alloc) assert.ok(r.pct >= 7.99 && r.pct <= 30.01, `${r.symbol} ${r.pct}`);
});

test('buildAllocation caps a dominant pick', () => {
  const picks = [
    { symbol: 'BIG', name: 'Big', contract_address: '0x1', score: { total: 100 } },
    { symbol: 'S1', name: 'Small 1', contract_address: '0x2', score: { total: 10 } },
    { symbol: 'S2', name: 'Small 2', contract_address: '0x3', score: { total: 10 } },
  ];
  const alloc = buildAllocation(picks, { cap: 45, floor: 15 });
  assert.ok(alloc[0].pct <= 45.01, `BIG capped at ${alloc[0].pct}`);
  assert.ok(Math.abs(alloc.reduce((a, r) => a + r.pct, 0) - 100) < 0.001);
});

test('scoreToken: growing, verified token beats shrinking, unverified one', () => {
  const ctx = { minLog: 0, maxLog: 5, prev: { '0xaaa': 1000, '0xbbb': 1000 }, prevDate: '2026-11-28' };
  const grower = { contract_address: '0xaaa', total_supply: 1200, multiplier: 1, _verify: { match: true, diff_pct: 0.001 } };
  const shrinker = { contract_address: '0xbbb', total_supply: 700, multiplier: 1.5 };
  const sg = scoreToken(grower, ctx);
  const ss = scoreToken(shrinker, ctx);
  assert.ok(sg.total > ss.total, `${sg.total} > ${ss.total}`);
  assert.equal(sg.growthPct, 20);
  assert.equal(ss.growthPct, -30);
  assert.equal(sg.verify, 15);
  assert.equal(ss.verify, 7);
});

test('scoreToken: new listing gets discounted growth component', () => {
  const ctx = { minLog: 0, maxLog: 5, prev: {}, prevDate: '2026-11-28' };
  const t = { contract_address: '0xnew', total_supply: 5000, multiplier: 1 };
  const s = scoreToken(t, ctx);
  assert.equal(s.growth, 14);
  assert.equal(s.growthPct, null);
});

test('categorize maps well-known names', () => {
  assert.equal(categorize('NVIDIA Corporation'), 'AI & Compute');
  assert.equal(categorize('Tesla, Inc.'), 'EV & Mobility');
  assert.equal(categorize('Netflix Inc'), 'Media & Entertainment');
  assert.equal(categorize('Some Unknown Corp'), 'Other');
});
