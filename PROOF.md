# StonkPilot — On-chain Proof (Base Sepolia)

All StonkPilot agent decisions are anchored in the `AgentDecisionLog`
contract on **Base Sepolia** (chain 84532). Testnet only — no real funds,
no trading. Every entry below was verified by reading the contract and the
transaction receipts directly from a Base Sepolia RPC.

## Contract

- **Address:** `0x2Bb4e4C0C9737F1b10585A405dc308CD8Aa1aB06`
- **Explorer:** https://sepolia.basescan.org/address/0x2Bb4e4C0C9737F1b10585A405dc308CD8Aa1aB06
- **Source:** [`contracts/AgentDecisionLog.sol`](contracts/AgentDecisionLog.sol)
- **Agent wallet:** `0xB8C9946a978eAeBDE3389b00371AA92292827606` (testnet only)
- **Deploy tx:** `0x27bf7793a7ba394be5545dd9d6e78ba0fe0ee88fc15db52d01bce788c6b3a8d0`
  (block 66,869,582, status: success)
  https://sepolia.basescan.org/tx/0x27bf7793a7ba394be5545dd9d6e78ba0fe0ee88fc15db52d01bce788c6b3a8d0

The agent wallet was funded with 0.05 testnet ETH bridged from Ethereum
Sepolia through the canonical Base L1StandardBridge
(L1 tx `0x323fdbb8908916cc48df21dc8952393d591c10518f825a40961dcf2ac55fa8e3`).

## Anchored decisions

| # | Brief date | Summary | Tx | Block |
|---|---|---|---|---|
| 0 | 2026-12-03 | 2026-12-03 brief (balanced): MSTRc 20.86%, NFLXc 20.51%, HIMSc 19.69%, CRCLc 19.54%, HOODc 19.4% | [`0x1eaa929b…`](https://sepolia.basescan.org/tx/0x1eaa929bbe3d5dfbe46467b5e4e4f2fa5628eba872f9ffb42bfa6fbc543e2312) | 66,869,585 |

Brief hash for decision #0:
`0xa015d10241264cedb09a1ff58d4e106d66bc03fd4260ffae04669289c0456aaf`
(anchored 2026-12-03 11:03:05 UTC; verified equal to `brief_hash` in
`data/brief.json` by direct contract read).

New decisions are appended daily by `scripts/daily.mjs` through the quest
deadline; this table and `data/proof.json` are regenerated on each run.

## How to verify a brief yourself

1. Open `data/brief.json`, remove the `brief_hash` field, serialize the rest
   as canonical JSON (the agent uses `JSON.stringify` of the brief core).
2. SHA-256 the result.
3. Compare with `getLatest()` / `getDecision(i)` on the contract above, or
   with the `DecisionLogged` event in the anchoring transaction.

If they match, the brief you are reading is byte-identical to the one the
agent anchored at that timestamp — it cannot have been edited afterwards.

## Mainnet data verification (read-only)

The agent's supply figures are verified against **Base mainnet** (reads only,
no wallet, no funds): for the 3 Dec 2026 brief, the top 20 candidates'
`totalSupply()` values were read at Base mainnet block 65,524,813 and all 8
published picks matched the Coinbase API within 0.5% (worst Δ 0.110%).
Per-token verification details are in `data/brief.json`, and the web UI can
re-run the same check live from any token row.
