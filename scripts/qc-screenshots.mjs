#!/usr/bin/env node
/** Local QC: serve the site, load it in headless Chromium, capture console
 *  errors + screenshots (desktop full page, mobile, brief section). */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 8734;
const server = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: process.cwd(), stdio: 'ignore' });
await new Promise(r => setTimeout(r, 1200));

mkdirSync('shots', { recursive: true });
const browser = await chromium.launch();
const errors = [];

async function capture(name, viewport, fullPage = true, clipSelector = null) {
  const page = await browser.newPage({ viewport });
  page.on('console', m => { if (m.type() === 'error') errors.push(`[${name}] ${m.text()}`); });
  page.on('pageerror', e => errors.push(`[${name}] PAGEERROR ${e.message}`));
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(2500);
  const stats = await page.evaluate(() => ({
    tokens: document.querySelector('#stat-tokens')?.textContent,
    briefDate: document.querySelector('#stat-brief-date')?.textContent,
    decisions: document.querySelector('#stat-decisions')?.textContent,
    verified: document.querySelector('#stat-verified')?.textContent,
    pickCount: document.querySelectorAll('.pick').length,
    firstPick: document.querySelector('.pick-symbol')?.textContent,
    tableRows: document.querySelectorAll('#token-table tbody tr').length,
    simTotal: document.querySelector('#sim-output tfoot td.num')?.textContent,
    anchor: document.querySelector('#anchor-status')?.textContent,
  }));
  console.log(name, JSON.stringify(stats));
  if (clipSelector) {
    const el = await page.locator(clipSelector);
    await el.screenshot({ path: `shots/${name}.png` });
  } else {
    await page.screenshot({ path: `shots/${name}.png`, fullPage });
  }
  await page.close();
  return stats;
}

await capture('desktop-full', { width: 1400, height: 1000 });
await capture('desktop-brief', { width: 1400, height: 1000 }, false, '#brief');
await capture('mobile-full', { width: 390, height: 844 });

await browser.close();
server.kill();
console.log(errors.length ? 'CONSOLE ERRORS:\n' + errors.join('\n') : 'NO CONSOLE ERRORS');
