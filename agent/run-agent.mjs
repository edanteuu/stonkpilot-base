#!/usr/bin/env node
/**
 * StonkPilot agent — deterministic research agent for Base tokenized stocks.
 *
 * What it does, in order:
 *   1. Fetches the full Coinbase Tokenized Stocks API (paginated, no key).
 *   2. Writes a trimmed snapshot to data/tokens.json with fetch timestamp.
 *   3. Computes 5-day supply growth vs the previous snapshot in data/history.json
 *      (seeded from the 28 Nov 2026 snapshot; every run appends a new point).
 *   4. Scores every token with a published, deterministic formula (see scoreToken).
 *   5. Verifies the top candidates' totalSupply directly on Base mainnet via RPC
 *      and compares with the API value.
 *   6. Writes data/brief.json: top picks, rationale, paper allocation, risk note,
 *      and a SHA-256 hash of the brief (the hash is what gets logged on-chain).
 *
 * No prices are invented: every number comes from the API or an RPC read.
 * Run: node agent/run-agent.mjs
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://api.coinbase.com/v1/tokenized-stocks';
const RPC = 'https://mainnet.base.org';

const CATEGORY_RULES = [
  ['AI & Compute', /nvidia|advanced micro|broadcom|marvell|palantir|soundhound|anthropic|openai|super micro|arm holdings|qualcomm|intel|micron|applied materials|lam research|kla|asml|taiwan semi|arista|dell|hewlett|oracle|salesforce|servicenow|adobe|microsoft|alphabet|meta platforms|amazon|apple/i],
  ['EV & Mobility', /tesla|rivian|lucid|nio|xpang|xpeng|li auto|ford|general motors|uber|lyft|toyota|honda|ferrari/i],
  ['Finance & Crypto', /coinbase|robinhood|strategy|microstrategy|circle|block,|paypal|visa|mastercard|jpmorgan|goldman|morgan stanley|bank of america|wells fargo|citigroup|american express|sofi|upstart|affirm|marathon|riot|hut 8|cleanspark|bitdeer|galaxy|sharplink|bitmine/i],
  ['Media & Entertainment', /netflix|disney|warner|paramount|spotify|roku|electronic arts|take-two|roblox|unity|sony|trump media|reddit|pinterest|snap|trade desk|app lovin|applovin/i],
  ['Health & Biotech', /hims|moderna|pfizer|eli lilly|lilly|novo nordisk|unitedhealth|recursion|crispr|exact sciences|intuitive surgical|amgen|gilead|regeneron|vertex|biogen|illumina|dexcom|insulet/i],
  ['Consumer & Retail', /nike|starbucks|mcdonald|costco|walmart|target|home depot|lowe|chipotle|lululemon|airbnb|booking|expedia|doordash|instacart|shopify|etsy|ebay|best buy|dollar|tjx|ross|ulta|e\.l\.f|elf beauty|on holding|deckers|crocs|skechers/i],
  ['Energy & Industrials', /exxon|chevron|conocophillips|occidental|schlumberger|halliburton|bloom energy|first solar|enphase|sunrun|plug power|ge vernova|cat| caterpillar|deere|boeing|lockheed|rtx|raytheon|northrop|general dynamics|honeywell|emerson|eaton|parker/i],
  ['Telecom & Hardware', /at&t|verizon|t-mobile|nokia|ericsson|cisco|corning|lumentum|coherent|western digital|seagate|sandisk|sanmina|jabil|flex|celestica/i],
];

export function categorize(name) {
  for (const [cat, re] of CATEGORY_RULES) if (re.test(name)) return cat;
  return 'Other';
}

/** curl-based JSON fetch (Node's undici fetch is unreliable behind some proxies). */
function curlJson(url, { method = 'GET', body = null, retries = 3 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const args = ['-sS', '--max-time', '60', '-H', 'accept: application/json'];
      if (method === 'POST') args.push('-X', 'POST', '-H', 'content-type: application/json', '-d', body);
      args.push(url);
      const out = execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      return JSON.parse(out);
    } catch (e) { lastErr = e; }
  }
  throw new Error(`curl ${method} ${url} failed after ${retries} tries: ${lastErr?.message}`);
}

async function fetchAllTokens() {
  const tokens = [];
  let pageToken = null;
  for (let page = 0; page < 20; page++) {
    const url = pageToken ? `${API}?page_token=${encodeURIComponent(pageToken)}` : API;
    const body = curlJson(url);
    tokens.push(...(body.tokens ?? []));
    pageToken = body.next_page_token;
    if (!pageToken) break;
  }
  return tokens;
}

function trim(t) {
  return {
    contract_address: t.contract_address,
    symbol: t.symbol,
    name: t.name,
    decimals: t.decimals,
    icon_url: t.icon_url,
    total_supply: t.total_supply,
    multiplier: t.multiplier,
    first_mint_date: t.first_mint_date,
    isin: t.isin,
    category: categorize(t.name ?? ''),
  };
}

async function rpc(method, params) {
  const body = curlJson(RPC, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  if (body.error) throw new Error(`RPC ${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}

const TOTAL_SUPPLY_SELECTOR = '0x18160ddd'; // totalSupply()

async function verifySupplyOnChain(token) {
  const raw = await rpc('eth_call', [{ to: token.contract_address, data: TOTAL_SUPPLY_SELECTOR }, 'latest']);
  const onchain = Number(BigInt(raw)) / 10 ** (token.decimals ?? 8);
  const api = token.total_supply;
  const diffPct = api === 0 ? 0 : Math.abs(onchain - api) / api * 100;
  return { onchain_supply: onchain, api_supply: api, diff_pct: diffPct, match: diffPct < 0.5 };
}

/** Deterministic scoring. Components sum to 100. Published in the UI + README. */
export function scoreToken(t, ctx) {
  const reasons = [];
  // 1) Supply depth — log-scale percentile across all live tokens (35 pts)
  const logSupply = Math.log10(Math.max(t.total_supply, 0.0001));
  const depthPct = (logSupply - ctx.minLog) / Math.max(ctx.maxLog - ctx.minLog, 1e-9);
  const depth = 35 * Math.min(Math.max(depthPct, 0), 1);
  const pctN = Math.round(depthPct * 100);
  const ord = (n) => { const s = ['th','st','nd','rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
  reasons.push(`supply depth ${ord(pctN)} percentile (${fmtNum(t.total_supply)} tokens minted)`);

  // 2) Supply growth vs previous snapshot — net minting demand (35 pts)
  let growth, growthPct = null;
  if (ctx.prev && ctx.prev[t.contract_address.toLowerCase()] !== undefined) {
    const prev = ctx.prev[t.contract_address.toLowerCase()];
    growthPct = prev === 0 ? 0 : (t.total_supply - prev) / prev * 100;
    const clamped = Math.min(Math.max(growthPct, -40), 20);
    growth = 35 * ((clamped + 40) / 60);
    reasons.push(`supply ${growthPct >= 0 ? 'grew' : 'shrank'} ${Math.abs(growthPct).toFixed(1)}% since ${ctx.prevDate} (${fmtNum(prev)} → ${fmtNum(t.total_supply)})`);
  } else {
    growth = 14; // 40% of component: listed after the previous snapshot, unproven
    reasons.push(`listed after ${ctx.prevDate} — no growth history yet`);
  }

  // 3) Multiplier stability — 1.0 means no corporate-action adjustment (15 pts)
  const mult = t.multiplier ?? 1;
  let stability;
  if (mult === 1) { stability = 15; reasons.push('multiplier 1.0000 (no corporate-action adjustment)'); }
  else if (Math.abs(mult - 1) < 0.01) { stability = 12; reasons.push(`multiplier ${mult.toFixed(4)} (minor dividend adjustment)`); }
  else { stability = 8; reasons.push(`multiplier ${mult.toFixed(4)} (corporate action applied — check before sizing)`); }

  // 4) On-chain verification (15 pts) — filled after RPC check for top candidates
  const verify = t._verify ? (t._verify.match ? 15 : 0) : 7;
  if (t._verify) reasons.push(t._verify.match
    ? `on-chain totalSupply verified on Base mainnet (Δ ${t._verify.diff_pct.toFixed(3)}%)`
    : `⚠ on-chain supply differs from API by ${t._verify.diff_pct.toFixed(2)}%`);

  const total = depth + growth + stability + verify;
  return { total: round2(total), depth: round2(depth), growth: round2(growth), stability, verify, growthPct: growthPct === null ? null : round2(growthPct), reasons };
}

function fmtNum(n) { return n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n.toFixed(2); }
function round2(n) { return Math.round(n * 100) / 100; }

/** Score-weighted allocation with cap/floor, renormalized to exactly 100. */
export function buildAllocation(picks, { cap = 30, floor = 8 } = {}) {
  const weights = picks.map(p => p.score.total);
  const sum = weights.reduce((a, b) => a + b, 0);
  let alloc = weights.map(w => (w / sum) * 100);
  for (let iter = 0; iter < 20; iter++) {
    alloc = alloc.map(a => Math.min(Math.max(a, floor), cap));
    const s = alloc.reduce((a, b) => a + b, 0);
    alloc = alloc.map(a => a * 100 / s);
    if (alloc.every(a => a >= floor - 0.01 && a <= cap + 0.01)) break;
  }
  // exact 100.00 after rounding: adjust the largest position
  alloc = alloc.map(a => round2(a));
  const drift = round2(100 - alloc.reduce((a, b) => a + b, 0));
  const idx = alloc.indexOf(Math.max(...alloc));
  alloc[idx] = round2(alloc[idx] + drift);
  return picks.map((p, i) => ({ symbol: p.symbol, name: p.name, contract_address: p.contract_address, pct: alloc[i] }));
}

async function main() {
  const now = new Date();
  const fetchedAt = now.toISOString();
  console.log(`[agent] fetching ${API} …`);
  const raw = await fetchAllTokens();
  const tokens = raw.map(trim).filter(t => t.total_supply > 0);
  console.log(`[agent] ${tokens.length} live tokens with non-zero supply`);

  // history: previous snapshot supplies for growth calc
  const historyPath = join(ROOT, 'data', 'history.json');
  const history = existsSync(historyPath) ? JSON.parse(readFileSync(historyPath, 'utf8')) : { snapshots: [] };
  const prevSnap = history.snapshots[history.snapshots.length - 1] ?? null;
  const prev = prevSnap ? prevSnap.supplies : null;
  const prevDate = prevSnap ? prevSnap.date : 'previous snapshot';
  console.log(`[agent] previous snapshot: ${prevDate} (${prev ? Object.keys(prev).length : 0} tokens)`);

  const logs = tokens.map(t => Math.log10(Math.max(t.total_supply, 0.0001)));
  const ctx = { minLog: Math.min(...logs), maxLog: Math.max(...logs), prev, prevDate };

  // first pass score (verify=7 default), then verify top 20 on-chain, re-score
  for (const t of tokens) t._score = scoreToken(t, ctx);
  const candidates = [...tokens].sort((a, b) => b._score.total - a._score.total).slice(0, 20);
  const blockHex = await rpc('eth_blockNumber', []);
  const block = Number(BigInt(blockHex));
  console.log(`[agent] verifying top ${candidates.length} supplies on Base mainnet @ block ${block} …`);
  for (const t of candidates) {
    try { t._verify = await verifySupplyOnChain(t); }
    catch (e) { console.warn(`[agent] verify failed ${t.symbol}: ${e.message}`); }
    t._score = scoreToken(t, ctx);
  }

  const ranked = [...tokens].sort((a, b) => b._score.total - a._score.total);
  const picks = ranked.slice(0, 8).map(t => ({
    symbol: t.symbol, name: t.name, contract_address: t.contract_address,
    category: t.category, total_supply: t.total_supply,
    score: t._score, verify: t._verify ?? null,
  }));

  const allocations = {
    conservative: buildAllocation(picks.slice(0, 8), { cap: 20, floor: 6 }),
    balanced: buildAllocation(picks.slice(0, 5), { cap: 30, floor: 8 }),
    aggressive: buildAllocation(picks.slice(0, 3), { cap: 45, floor: 15 }),
  };

  const briefCore = {
    date: fetchedAt.slice(0, 10),
    generated_at: fetchedAt,
    agent: 'StonkPilot v1 (deterministic)',
    universe: { tokens_live: tokens.length, source: API, verified_block: block },
    methodology: 'Score = supply depth 35 + supply growth vs previous snapshot 35 + multiplier stability 15 + on-chain supply verification 15. Growth uses real minted-supply change (net demand), not price. No price forecasts.',
    picks,
    allocations,
    risk_note: 'Tokenized stocks carry issuer, custody, liquidity and market risk. Supply growth signals minting demand, not future returns. This brief is an educational simulation — not financial advice, no real trading is offered, and the product is not for US users.',
  };
  const briefHash = '0x' + createHash('sha256').update(JSON.stringify(briefCore)).digest('hex');
  const brief = { ...briefCore, brief_hash: briefHash };

  // write outputs
  writeFileSync(join(ROOT, 'data', 'tokens.json'), JSON.stringify({
    fetched_at: fetchedAt, source: API, count: tokens.length,
    tokens: tokens.map(({ _score, _verify, ...rest }) => rest),
  }, null, 1));
  writeFileSync(join(ROOT, 'data', 'brief.json'), JSON.stringify(brief, null, 1));
  history.snapshots.push({
    date: fetchedAt.slice(0, 10), fetched_at: fetchedAt,
    supplies: Object.fromEntries(tokens.map(t => [t.contract_address.toLowerCase(), t.total_supply])),
  });
  writeFileSync(historyPath, JSON.stringify(history));

  console.log(`[agent] brief ${brief.date} hash ${briefHash}`);
  for (const p of picks.slice(0, 5)) console.log(`  ${p.symbol} score ${p.score.total} — ${p.score.reasons[1]}`);
  console.log('[agent] wrote data/tokens.json, data/brief.json, data/history.json');
}

if (process.argv[1] && process.argv[1].endsWith('run-agent.mjs')) {
  main().catch(e => { console.error('[agent] FAILED:', e); process.exit(1); });
}
