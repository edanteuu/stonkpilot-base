#!/usr/bin/env node
/**
 * Compile + deploy AgentDecisionLog to Base Sepolia, then anchor the current
 * agent brief (data/brief.json) as decision #0.
 *
 * Wallet: read from STONKPILOT_WALLET_FILE env var, or the default goal
 * hidden_files path. The key is never printed and never written to the repo.
 * Writes data/proof.json (contract address, tx hashes — public info only).
 */
import { ethers } from 'ethers';
import solc from 'solc';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RPC = 'https://sepolia.base.org';
const EXPLORER = 'https://sepolia.basescan.org';
const WALLET_FILE = process.env.STONKPILOT_WALLET_FILE
  ?? '/home/hatch/workspace/goals/base-stocks-stocks-maxxing-season-submission/hidden_files/stonkpilot-agent-wallet.json';

function compile() {
  const source = readFileSync(join(ROOT, 'contracts', 'AgentDecisionLog.sol'), 'utf8');
  const input = {
    language: 'Solidity',
    sources: { 'AgentDecisionLog.sol': { content: source } },
    settings: { optimizer: { enabled: true, runs: 200 }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors ?? []).filter(e => e.severity === 'error');
  if (errors.length) throw new Error('solc: ' + errors.map(e => e.formattedMessage).join('\n'));
  const c = out.contracts['AgentDecisionLog.sol'].AgentDecisionLog;
  return { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object };
}

function briefSummary(brief) {
  const alloc = brief.allocations.balanced.map(a => `${a.symbol} ${a.pct}%`).join(', ');
  return `${brief.date} brief (balanced): ${alloc}`;
}

async function main() {
  const wallet = JSON.parse(readFileSync(WALLET_FILE, 'utf8'));
  const provider = new ethers.JsonRpcProvider(RPC);
  const signer = new ethers.Wallet(wallet.private_key, provider);
  const balance = await provider.getBalance(signer.address);
  console.log(`agent wallet ${signer.address} balance ${ethers.formatEther(balance)} ETH (Base Sepolia)`);
  if (balance === 0n) throw new Error('agent wallet has 0 Base Sepolia ETH — fund it first');

  const { abi, bytecode } = compile();
  console.log('compiled AgentDecisionLog.sol OK');

  const proofPath = join(ROOT, 'data', 'proof.json');
  let proof = existsSync(proofPath) ? JSON.parse(readFileSync(proofPath, 'utf8')) : null;

  let contract;
  if (proof?.contract_address) {
    contract = new ethers.Contract(proof.contract_address, abi, signer);
    console.log(`reusing deployed contract ${proof.contract_address}`);
  } else {
    const factory = new ethers.ContractFactory(abi, bytecode, signer);
    contract = await factory.deploy();
    const deployTx = contract.deploymentTransaction();
    console.log(`deploy tx ${deployTx.hash}`);
    await contract.waitForDeployment();
    const address = await contract.getAddress();
    const rc = await deployTx.wait();
    console.log(`deployed at ${address} status ${rc.status} block ${rc.blockNumber}`);
    proof = {
      network: 'Base Sepolia',
      chain_id: 84532,
      contract_address: address,
      contract_url: `${EXPLORER}/address/${address}`,
      agent_address: signer.address,
      deploy_tx: deployTx.hash,
      deploy_tx_url: `${EXPLORER}/tx/${deployTx.hash}`,
      decisions: [],
    };
  }

  // Anchor current brief if its hash is not already the latest decision.
  const brief = JSON.parse(readFileSync(join(ROOT, 'data', 'brief.json'), 'utf8'));
  const count = Number(await contract.getDecisionCount());
  let already = false;
  if (count > 0) {
    const [, latestHash] = await contract.getLatest();
    already = latestHash.toLowerCase() === brief.brief_hash.toLowerCase();
  }
  if (already) {
    console.log(`brief ${brief.date} already anchored as decision #${count - 1}`);
  } else {
    const summary = briefSummary(brief);
    const tx = await contract.logDecision(brief.brief_hash, summary);
    console.log(`logDecision tx ${tx.hash} — "${summary}"`);
    const rc = await tx.wait();
    console.log(`status ${rc.status} block ${rc.blockNumber}`);
    proof.decisions.push({
      index: count,
      date: brief.date,
      brief_hash: brief.brief_hash,
      summary,
      tx: tx.hash,
      tx_url: `${EXPLORER}/tx/${tx.hash}`,
      block: rc.blockNumber,
    });
  }

  proof.updated_at = new Date().toISOString();
  writeFileSync(proofPath, JSON.stringify(proof, null, 1));
  console.log('wrote data/proof.json');
}

main().catch(e => { console.error('DEPLOY FAILED:', e.message); process.exit(1); });
