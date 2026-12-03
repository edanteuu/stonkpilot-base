#!/usr/bin/env node
/**
 * Daily StonkPilot run: regenerate the brief from live data, then anchor it
 * on Base Sepolia as the next AgentDecisionLog decision.
 *
 * Intended cadence: once per day through the quest deadline (12 Dec 2026),
 * building a real testnet usage trail — one decision tx per day.
 * Run manually:  node scripts/daily.mjs
 * Or schedule it (cron example, 08:00 Asia/Jakarta daily):
 *   0 8 * * *  cd /path/to/stonkpilot && node scripts/daily.mjs >> daily.log 2>&1
 *
 * After each run, commit + push data/ (tokens.json, brief.json, history.json,
 * proof.json) so the public site shows the new brief and its anchor.
 */
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(label, args) {
  console.log(`\n=== ${label} ===`);
  execFileSync('node', args, { cwd: ROOT, stdio: 'inherit' });
}

run('1/2 regenerate brief from live API + on-chain verification', ['agent/run-agent.mjs']);
run('2/2 anchor brief hash on Base Sepolia', ['scripts/deploy.mjs']);
console.log('\nDaily run complete. Next: commit + push data/ to publish the new brief.');
