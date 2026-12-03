import { allocateAmount } from './lib/simulate.mjs';

const $ = sel => document.querySelector(sel);
const fmt = n => n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n.toFixed(2);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BASESCAN = 'https://basescan.org';
const SEPOLIA_SCAN = 'https://sepolia.basescan.org';
const MAINNET_RPC = 'https://mainnet.base.org';
const SEPOLIA_RPC = 'https://sepolia.base.org';
const ALLOC_COLORS = ['#0052ff', '#2fbf71', '#ffb020', '#ff5c6c', '#9b6bff', '#26c6da', '#ff8a5c', '#7ee787'];

let TOKENS = [], BRIEF = null, PROOF = null, PREV = null, PREV_DATE = '';
let profile = 'balanced';

async function rpc(url, method, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(body.error.message || 'RPC error');
  return body.result;
}

/** Live totalSupply() read from Base mainnet, compared with the API snapshot. */
async function verifySupply(token) {
  const [raw, blockHex] = await Promise.all([
    rpc(MAINNET_RPC, 'eth_call', [{ to: token.contract_address, data: '0x18160ddd' }, 'latest']),
    rpc(MAINNET_RPC, 'eth_blockNumber', []),
  ]);
  const onchain = Number(BigInt(raw)) / 10 ** (token.decimals ?? 8);
  const diffPct = token.total_supply === 0 ? 0 : Math.abs(onchain - token.total_supply) / token.total_supply * 100;
  return { onchain, diffPct, match: diffPct < 0.5, block: Number(BigInt(blockHex)) };
}

function growthOf(t) {
  if (!PREV) return null;
  const prev = PREV[t.contract_address.toLowerCase()];
  if (prev === undefined || prev === 0) return null;
  return (t.total_supply - prev) / prev * 100;
}

/* ---------- brief ---------- */
function renderBrief() {
  $('#brief-date').textContent = `· ${BRIEF.date}`;
  $('#brief-meta').innerHTML =
    `Generated ${esc(new Date(BRIEF.generated_at).toLocaleString('en-GB', { timeZone: 'UTC' }))} UTC by ${esc(BRIEF.agent)} from ${BRIEF.universe.tokens_live} live tokens. ` +
    `Top candidates' supplies were verified on Base mainnet at block ${BRIEF.universe.verified_block.toLocaleString()}. ` +
    `Scoring: supply depth 35 · supply growth 35 · multiplier stability 15 · on-chain verification 15.`;
  $('#brief-hash').textContent = BRIEF.brief_hash;
  $('#risk-note').textContent = BRIEF.risk_note;

  const iconBySymbol = Object.fromEntries(TOKENS.map(t => [t.symbol, t.icon_url]));
  $('#picks').innerHTML = BRIEF.picks.map((p, i) => {
    const s = p.score;
    const verifyBadge = p.verify
      ? (p.verify.match
        ? `<span class="badge ok">✓ supply verified on-chain (Δ ${p.verify.diff_pct.toFixed(3)}%)</span>`
        : `<span class="badge warn">⚠ supply mismatch Δ ${p.verify.diff_pct.toFixed(2)}%</span>`)
      : `<span class="badge">not in verification set</span>`;
    const growthBadge = s.growthPct === null
      ? `<span class="badge">new listing</span>`
      : `<span class="badge ${s.growthPct >= 0 ? 'ok' : 'warn'}">${s.growthPct >= 0 ? '▲' : '▼'} ${Math.abs(s.growthPct).toFixed(1)}% supply</span>`;
    return `<article class="pick">
      <div class="pick-head">
        ${iconBySymbol[p.symbol] ? `<img src="${esc(iconBySymbol[p.symbol])}" alt="" loading="lazy" onerror="this.remove()">` : ''}
        <div><div class="pick-symbol">#${i + 1} ${esc(p.symbol)}</div><div class="pick-name">${esc(p.name)} · ${esc(p.category)}</div></div>
        <div class="pick-score"><b>${s.total.toFixed(1)}</b><span>agent score</span></div>
      </div>
      <div class="bar"><i style="width:${Math.min(s.total, 100)}%"></i></div>
      <div class="comp"><span>Supply depth</span><b>${s.depth.toFixed(1)} / 35</b></div>
      <div class="comp"><span>Supply growth</span><b>${s.growth.toFixed(1)} / 35</b></div>
      <div class="comp"><span>Multiplier stability</span><b>${s.stability} / 15</b></div>
      <div class="comp"><span>On-chain verification</span><b>${s.verify} / 15</b></div>
      <ul class="reasons">${s.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>
      <div class="badges">${growthBadge}${verifyBadge}<span class="badge">supply ${fmt(p.total_supply)}</span></div>
      <p class="fineprint" style="margin-top:10px"><a href="${BASESCAN}/token/${p.contract_address}" target="_blank" rel="noopener">View ${esc(p.symbol)} on BaseScan ↗</a></p>
    </article>`;
  }).join('');
}

/* ---------- simulator ---------- */
function renderSimulator() {
  const amount = Number($('#sim-amount').value);
  const out = $('#sim-output');
  if (!BRIEF || !Number.isFinite(amount) || amount <= 0) { out.innerHTML = '<p class="fineprint">Enter a positive amount.</p>'; return; }
  const rows = allocateAmount(BRIEF.allocations[profile], amount);
  const bar = rows.map((r, i) => `<div style="width:${r.pct}%;background:${ALLOC_COLORS[i % ALLOC_COLORS.length]}" title="${esc(r.symbol)} ${r.pct}%">${r.pct >= 9 ? esc(r.symbol) : ''}</div>`).join('');
  const total = rows.reduce((a, r) => a + r.dollars, 0);
  out.innerHTML = `
    <div class="alloc-bar">${bar}</div>
    <div class="table-scroll"><table>
      <thead><tr><th>Token</th><th>Company</th><th class="num">Allocation</th><th class="num">Simulated amount</th></tr></thead>
      <tbody>${rows.map(r => `<tr>
        <td class="tok">${esc(r.symbol)}</td><td>${esc(r.name)}</td>
        <td class="num">${r.pct.toFixed(2)}%</td>
        <td class="num">$${r.dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      </tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3"><b>Total (simulated)</b></td><td class="num"><b>$${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></td></tr></tfoot>
    </table></div>
    <p class="fineprint">${esc(profile)} profile from the ${esc(BRIEF.date)} brief. Simulation only — tokenized-stock prices move, and this is not a recommendation.</p>`;
}

/* ---------- token universe ---------- */
function renderTable() {
  const q = $('#token-search').value.trim().toLowerCase();
  const cat = $('#token-category').value;
  const sort = $('#token-sort').value;
  let rows = TOKENS.filter(t =>
    (!q || t.symbol.toLowerCase().includes(q) || t.name.toLowerCase().includes(q)) &&
    (!cat || t.category === cat));
  if (sort === 'supply') rows.sort((a, b) => b.total_supply - a.total_supply);
  else if (sort === 'symbol') rows.sort((a, b) => a.symbol.localeCompare(b.symbol));
  else rows.sort((a, b) => (growthOf(b) ?? -Infinity) - (growthOf(a) ?? -Infinity));

  const shown = rows.slice(0, 120);
  $('#token-table tbody').innerHTML = shown.map(t => {
    const g = growthOf(t);
    const gCell = g === null ? '<span class="fineprint">new</span>'
      : `<span class="${g >= 0 ? 'up' : 'down'}">${g >= 0 ? '+' : ''}${g.toFixed(1)}%</span>`;
    return `<tr>
      <td><span class="tok">${t.icon_url ? `<img src="${esc(t.icon_url)}" alt="" loading="lazy" onerror="this.remove()">` : ''}${esc(t.symbol)}</span></td>
      <td>${esc(t.name)}</td>
      <td>${esc(t.category)}</td>
      <td class="num">${fmt(t.total_supply)}</td>
      <td class="num">${gCell}</td>
      <td>${(t.multiplier ?? 1).toFixed(4)}</td>
      <td><button class="verify-btn" data-verify="${esc(t.contract_address)}">Verify live</button> <span class="verify-result" id="vr-${esc(t.contract_address.slice(2, 10))}"></span></td>
      <td><a class="mono" href="${BASESCAN}/address/${t.contract_address}" target="_blank" rel="noopener">${t.contract_address.slice(0, 6)}…${t.contract_address.slice(-4)} ↗</a></td>
    </tr>`;
  }).join('') || '<tr><td colspan="8">No tokens match.</td></tr>';
  $('#universe-meta').dataset.showing = `${shown.length} of ${rows.length} matching tokens shown`;
}

async function onVerifyClick(btn) {
  const addr = btn.dataset.verify;
  const token = TOKENS.find(t => t.contract_address === addr);
  const cell = document.getElementById('vr-' + addr.slice(2, 10));
  btn.disabled = true; btn.textContent = 'Reading chain…';
  try {
    const v = await verifySupply(token);
    cell.innerHTML = v.match
      ? `<span class="up">✓ ${fmt(v.onchain)} @ block ${v.block.toLocaleString()}</span>`
      : `<span class="down">Δ ${v.diffPct.toFixed(2)}% (${fmt(v.onchain)})</span>`;
    btn.textContent = 'Verify again';
  } catch (e) {
    cell.innerHTML = `<span class="down">RPC error — retry</span>`;
    btn.textContent = 'Verify live';
  } finally { btn.disabled = false; }
}

/* ---------- on-chain proof ---------- */
function decodeLatest(hex) {
  const h = hex.slice(2);
  const word = i => h.slice(i * 64, (i + 1) * 64);
  const ts = Number(BigInt('0x' + word(0)));
  const hash = '0x' + word(1);
  const strOff = Number(BigInt('0x' + word(2))) * 2;
  const strLen = Number(BigInt('0x' + h.slice(strOff, strOff + 64)));
  const strHex = h.slice(strOff + 64, strOff + 64 + strLen * 2);
  const summary = new TextDecoder().decode(Uint8Array.from(strHex.match(/../g).map(b => parseInt(b, 16))));
  const agent = '0x' + word(3).slice(24);
  return { ts, hash, summary, agent };
}

async function renderProof() {
  const panel = $('#proof-panel');
  if (!PROOF?.contract_address) {
    panel.innerHTML = '<div class="proof-card"><p>Contract deployment is in progress — proof links will appear here once the first decision is anchored.</p></div>';
    $('#stat-decisions').textContent = '0';
    return;
  }
  const addr = PROOF.contract_address;
  let live = '';
  try {
    const countHex = await rpc(SEPOLIA_RPC, 'eth_call', [{ to: addr, data: '0xe4ff19da' }, 'latest']);
    const count = Number(BigInt(countHex));
    $('#stat-decisions').textContent = String(count);
    if (count > 0) {
      const latestHex = await rpc(SEPOLIA_RPC, 'eth_call', [{ to: addr, data: '0xc36af460' }, 'latest']);
      const d = decodeLatest(latestHex);
      const matchesBrief = BRIEF && d.hash.toLowerCase() === BRIEF.brief_hash.toLowerCase();
      live = `<dl>
        <dt>Decisions on-chain (live read)</dt><dd><b>${count}</b></dd>
        <dt>Latest decision</dt><dd>${esc(d.summary)}</dd>
        <dt>Anchored at</dt><dd>${new Date(d.ts * 1000).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC</dd>
        <dt>Latest brief hash</dt><dd><code>${esc(d.hash)}</code></dd>
        <dt>Matches brief above?</dt><dd>${matchesBrief ? '<span class="up">✓ Yes — the brief on this page is the anchored one</span>' : '<span class="down">A newer brief is anchored than the snapshot on this page</span>'}</dd>
      </dl>`;
      const status = $('#anchor-status');
      if (matchesBrief) { status.textContent = '✓ anchored on Base Sepolia'; status.classList.remove('pending'); }
      else { status.textContent = 'newer brief anchored on-chain'; status.classList.add('pending'); }
    }
  } catch (e) {
    live = `<p class="fineprint">Live contract read failed (${esc(e.message)}) — static proof below still applies.</p>`;
    $('#stat-decisions').textContent = String(PROOF.decisions?.length ?? 0);
    const last = PROOF.decisions?.[PROOF.decisions.length - 1];
    if (last && BRIEF && last.brief_hash.toLowerCase() === BRIEF.brief_hash.toLowerCase()) {
      const status = $('#anchor-status');
      status.textContent = '✓ anchored on Base Sepolia';
      status.classList.remove('pending');
    }
  }
  const decisions = (PROOF.decisions ?? []).map(d => `<tr>
    <td>#${d.index}</td><td>${esc(d.date)}</td><td>${esc(d.summary)}</td>
    <td><a href="${esc(d.tx_url)}" target="_blank" rel="noopener">tx ↗</a></td></tr>`).join('');
  panel.innerHTML = `<div class="proof-card">
    <dl>
      <dt>Contract</dt><dd><a href="${esc(PROOF.contract_url)}" target="_blank" rel="noopener"><code>${esc(addr)}</code> ↗</a> (Base Sepolia, chain 84532)</dd>
      <dt>Agent wallet</dt><dd><code>${esc(PROOF.agent_address)}</code> (testnet only)</dd>
      <dt>Deploy tx</dt><dd><a href="${esc(PROOF.deploy_tx_url)}" target="_blank" rel="noopener">${esc(PROOF.deploy_tx.slice(0, 18))}… ↗</a></dd>
    </dl>
    ${live}
    ${decisions ? `<div class="table-scroll"><table><thead><tr><th>#</th><th>Brief date</th><th>Anchored summary</th><th>Transaction</th></tr></thead><tbody>${decisions}</tbody></table></div>` : ''}
    <p class="fineprint">Verify it yourself: recompute SHA-256 of the canonical brief JSON in <code>data/brief.json</code> (without the <code>brief_hash</code> field) and compare with the on-chain hash.</p>
  </div>`;
}

/* ---------- build log ---------- */
const BUILD_LOG = [
  ['2026-12-03', '<b>Agent v1 live.</b> Deterministic scoring over the full Coinbase Tokenized Stocks API (445 listed, 236 with minted supply), 5-day supply-growth signal vs the 28 Nov snapshot, on-chain supply verification at block 65,524,813. First brief: MSTRc, NFLXc, HIMSc, CRCLc, HOODc.'],
  ['2026-12-03', '<b>AgentDecisionLog deployed on Base Sepolia</b> and brief #0 anchored — every daily brief from here is hash-anchored so it can\'t be edited after the fact.'],
  ['2026-12-03', '<b>Paper simulator + live verification UI shipped.</b> Any token row can be verified against Base mainnet in one click.'],
  ['Next', '<b>Daily briefs through 12 Dec</b> — one anchored decision per day, posted in public on X. <span class="fineprint">(X links will be added here.)</span>'],
];

/* ---------- boot ---------- */
async function boot() {
  const [tokensRes, briefRes, historyRes, proofRes] = await Promise.all([
    fetch('data/tokens.json'), fetch('data/brief.json'),
    fetch('data/history.json').catch(() => null), fetch('data/proof.json').catch(() => null),
  ]);
  const tokensData = await tokensRes.json();
  BRIEF = await briefRes.json();
  TOKENS = tokensData.tokens;
  if (historyRes?.ok) {
    const history = await historyRes.json();
    const snaps = history.snapshots;
    if (snaps.length >= 2) { PREV = snaps[snaps.length - 2].supplies; PREV_DATE = snaps[snaps.length - 2].date; }
    else if (snaps.length === 1) { PREV = snaps[0].supplies; PREV_DATE = snaps[0].date; }
  }
  if (proofRes?.ok) PROOF = await proofRes.json();

  $('#stat-tokens').textContent = String(TOKENS.length);
  $('#stat-brief-date').textContent = BRIEF.date;
  const verifiedCount = BRIEF.picks.filter(p => p.verify?.match).length;
  $('#stat-verified').textContent = `${verifiedCount}/${BRIEF.picks.length}`;
  $('#universe-meta').textContent =
    `${TOKENS.length} tokens with minted supply · API snapshot ${new Date(tokensData.fetched_at).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC from ${tokensData.source}` +
    (PREV_DATE ? ` · growth vs ${PREV_DATE} snapshot` : '');

  const cats = [...new Set(TOKENS.map(t => t.category))].sort();
  $('#token-category').innerHTML = '<option value="">All categories</option>' + cats.map(c => `<option>${esc(c)}</option>`).join('');

  renderBrief();
  renderSimulator();
  renderTable();
  renderProof();
  $('#buildlog-list').innerHTML = BUILD_LOG.map(([d, html]) => `<li><time>${esc(d)}</time><p>${html}</p></li>`).join('');

  // live-verify the top pick in the background as a freshness signal
  try {
    const top = TOKENS.find(t => t.symbol === BRIEF.picks[0].symbol);
    const v = await verifySupply(top);
    if (v.match) $('#stat-verified').textContent = `${verifiedCount}/${BRIEF.picks.length} ✓ live`;
  } catch { /* snapshot verification already shown */ }
}

$('#sim-amount').addEventListener('input', renderSimulator);
document.querySelectorAll('.profile-group button').forEach(btn => btn.addEventListener('click', () => {
  profile = btn.dataset.profile;
  document.querySelectorAll('.profile-group button').forEach(b => b.classList.toggle('active', b === btn));
  renderSimulator();
}));
['token-search', 'token-category', 'token-sort'].forEach(id => {
  document.getElementById(id).addEventListener('input', renderTable);
  document.getElementById(id).addEventListener('change', renderTable);
});
document.getElementById('token-table').addEventListener('click', e => {
  const btn = e.target.closest('[data-verify]');
  if (btn) onVerifyClick(btn);
});

boot().catch(e => {
  $('#brief-meta').textContent = 'Failed to load agent data: ' + e.message;
});
