/**
 * Paper-portfolio simulator math — shared by the web UI and the unit tests.
 * Applies a percentage allocation to a dollar amount with exact cent rounding:
 * every position is rounded down to cents, then the leftover cents go to the
 * largest position, so the rows always sum to the input amount exactly.
 * Simulation only — no orders are placed anywhere.
 */
export function allocateAmount(allocation, amount) {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('amount must be a positive number');
  const totalPct = allocation.reduce((a, r) => a + r.pct, 0);
  if (Math.abs(totalPct - 100) > 0.01) throw new Error(`allocation must sum to 100, got ${totalPct}`);
  const totalCents = Math.round(amount * 100);
  // integer basis-point math (pct has 2 decimals) avoids float drift
  const rows = allocation.map(r => ({
    symbol: r.symbol,
    name: r.name,
    contract_address: r.contract_address,
    pct: r.pct,
    cents: Math.floor(totalCents * Math.round(r.pct * 100) / 10000),
  }));
  let leftover = totalCents - rows.reduce((a, r) => a + r.cents, 0);
  const largest = rows.reduce((best, r, i) => (r.pct > rows[best].pct ? i : best), 0);
  rows[largest].cents += leftover;
  return rows.map(r => ({ ...r, dollars: r.cents / 100 }));
}
