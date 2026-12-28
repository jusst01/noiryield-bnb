'use client';

import { useCallback, useEffect, useState } from 'react';
import { decodeEventLog } from 'viem';
import { poseidon2 } from 'poseidon-lite';
import {
  BSC_TESTNET_RPC_FALLBACKS,
  NOIR_YIELD_VAULT_ABI,
} from '@/lib/vault-config';

// Mini-consumer: an independent second surface that consumes NoirYield
// receipts. It trusts nothing from this site's server except the leaf
// list, and even that it re-checks: the Poseidon root is recomputed
// in your browser and compared with the root the vault reports, and
// any transaction receipt is fetched straight from a public Chain 97
// RPC and decoded locally. No wallet, no keys.

const TREE_DEPTH = 12;
const ZEROS: bigint[] = (() => {
  const zeros: bigint[] = [0n];
  for (let i = 1; i < TREE_DEPTH; i += 1) {
    zeros.push(poseidon2([zeros[i - 1]!, zeros[i - 1]!]));
  }
  return zeros;
})();

function computeRoot(leaves: readonly bigint[]): bigint {
  let level: bigint[] = [...leaves];
  if (level.length === 0) return poseidon2([ZEROS[TREE_DEPTH - 1]!, ZEROS[TREE_DEPTH - 1]!]);
  for (let d = 0; d < TREE_DEPTH; d += 1) {
    const next: bigint[] = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(poseidon2([level[i]!, level[i + 1] ?? ZEROS[d]!]));
    }
    level = next;
  }
  return level[0]!;
}

interface MerkleSnapshot {
  vaultAddress: string;
  leaves: string[];
  onChainRoot: string;
  rootMatches: boolean;
  nextLeafIndex: number;
}

interface TxResult {
  status: string;
  blockNumber: number;
  events: string[];
}

function formatTbnb(wei: bigint): string {
  const whole = wei / 10n ** 18n;
  const frac = ((wei % 10n ** 18n) * 10n ** 6n) / 10n ** 18n;
  return `${whole}.${frac.toString().padStart(6, '0')} tBNB`;
}

async function rpcCall(method: string, params: unknown[]): Promise<unknown> {
  let lastErr: Error | null = null;
  for (const url of BSC_TESTNET_RPC_FALLBACKS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const body = (await res.json()) as { result?: unknown; error?: { message?: string } };
      if (body.error) throw new Error(body.error.message ?? 'RPC error');
      return body.result;
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastErr ?? new Error('All Chain 97 RPC endpoints failed.');
}

export function ReceiptVerifier({
  demoHarvestTx,
  organicLeaf,
  organicLeafIndex,
}: {
  demoHarvestTx: string;
  organicLeaf: string;
  organicLeafIndex: number;
}) {
  const [snapshot, setSnapshot] = useState<MerkleSnapshot | null>(null);
  const [snapError, setSnapError] = useState<string | null>(null);
  const [leafInput, setLeafInput] = useState<string>(organicLeaf);
  const [leafResult, setLeafResult] = useState<string | null>(null);
  const [txInput, setTxInput] = useState<string>(demoHarvestTx);
  const [txResult, setTxResult] = useState<TxResult | null>(null);
  const [txError, setTxError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch('/api/vault/merkle')
      .then(async (res) => {
        const body = (await res.json()) as MerkleSnapshot & { message?: string };
        if (!res.ok) throw new Error(body.message ?? `HTTP ${res.status}`);
        if (alive) setSnapshot(body);
      })
      .catch((err: unknown) => {
        if (alive) setSnapError(err instanceof Error ? err.message : 'Merkle read failed.');
      });
    return () => {
      alive = false;
    };
  }, []);

  const browserRoot = snapshot
    ? computeRoot(snapshot.leaves.map((l) => BigInt(l))).toString()
    : null;
  const rootOk =
    snapshot !== null && browserRoot === snapshot.onChainRoot && snapshot.rootMatches;

  const checkLeaf = useCallback(() => {
    if (!snapshot) return;
    const needle = leafInput.trim();
    const idx = snapshot.leaves.indexOf(needle);
    if (idx === -1) {
      setLeafResult(
        'NOT FOUND: this commitment is not a leaf in the current vault tree.',
      );
    } else {
      setLeafResult(
        `INCLUDED: leaf index ${idx} of ${snapshot.leaves.length}, under the root recomputed in your browser above.`,
      );
    }
  }, [leafInput, snapshot]);

  const checkTx = useCallback(async () => {
    setBusy(true);
    setTxError(null);
    setTxResult(null);
    try {
      const hash = txInput.trim();
      if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) {
        throw new Error('Enter a 0x-prefixed 32-byte transaction hash.');
      }
      const receipt = (await rpcCall('eth_getTransactionReceipt', [hash])) as {
        status: string;
        blockNumber: string;
        logs: Array<{ address: string; data: `0x${string}`; topics: `0x${string}`[] }>;
      } | null;
      if (!receipt) throw new Error('Transaction not found on Chain 97.');
      const events: string[] = [];
      for (const log of receipt.logs) {
        try {
          const decoded = decodeEventLog({
            abi: NOIR_YIELD_VAULT_ABI,
            data: log.data,
            topics: log.topics as [`0x${string}`, ...`0x${string}`[]],
          });
          if (decoded.eventName === 'PrivateYieldDeposit') {
            events.push(
              `PrivateYieldDeposit · leafIndex=${decoded.args.leafIndex} · assets=${formatTbnb(decoded.args.assets)}`,
            );
          } else if (decoded.eventName === 'PrivateYieldExit') {
            events.push(
              `PrivateYieldExit · assetsOut=${formatTbnb(decoded.args.assetsOut)} · relayerFee=${formatTbnb(decoded.args.relayerFee)} · changeNote=${decoded.args.hasChangeNote ? `yes (leaf ${decoded.args.changeLeafIndex})` : 'no (full exit)'}`,
            );
          } else if (decoded.eventName === 'YieldDonated') {
            events.push(`YieldDonated · assets=${formatTbnb(decoded.args.assets)}`);
          } else if (decoded.eventName === 'AtomicYieldLockSettled') {
            events.push(
              `AtomicYieldLockSettled · leafIndex=${decoded.args.leafIndex} · assets=${formatTbnb(decoded.args.assets)}`,
            );
          }
        } catch {
          // not a vault event
        }
      }
      setTxResult({
        status: receipt.status === '0x1' ? 'success' : 'reverted',
        blockNumber: Number.parseInt(receipt.blockNumber, 16),
        events,
      });
    } catch (err) {
      setTxError(err instanceof Error ? err.message : 'Receipt check failed.');
    } finally {
      setBusy(false);
    }
  }, [txInput]);

  return (
    <div>
      <section className="doc-chapter">
        <p className="kicker">Step 1 / Recompute the tree root in your browser</p>
        <h2>Merkle root check</h2>
        {snapError ? (
          <p>Live Merkle read failed ({snapError}).</p>
        ) : snapshot ? (
          <div className="doc-cards">
            <article className="doc-card">
              <h3 style={{ marginTop: 0 }}>
                {rootOk ? 'ROOT MATCHES' : 'ROOT MISMATCH'}
              </h3>
              <p style={{ wordBreak: 'break-all', marginBottom: 0 }}>
                Vault <code>{snapshot.vaultAddress}</code> · {snapshot.leaves.length} leaves ·
                nextLeafIndex {snapshot.nextLeafIndex}
                <br />
                On-chain root: <code>{snapshot.onChainRoot}</code>
                <br />
                Browser-recomputed root: <code>{browserRoot}</code>
              </p>
            </article>
          </div>
        ) : (
          <p>Fetching leaves from /api/vault/merkle…</p>
        )}
      </section>

      <section className="doc-chapter">
        <p className="kicker">Step 2 / Is a note commitment in the tree?</p>
        <h2>Leaf inclusion check</h2>
        <p>
          Prefilled with the live organic note (leaf {organicLeafIndex}). Paste any note
          commitment to check it against the same leaf list whose root you just recomputed.
        </p>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <input
            value={leafInput}
            onChange={(e) => setLeafInput(e.target.value)}
            aria-label="Note commitment"
            style={{ flex: '1 1 320px', minWidth: 0, padding: '0.55rem 0.7rem' }}
          />
          <button type="button" className="launch pressable" onClick={checkLeaf} disabled={!snapshot}>
            Check inclusion
          </button>
        </div>
        {leafResult ? <p style={{ marginTop: '0.8rem' }}><strong>{leafResult}</strong></p> : null}
      </section>

      <section className="doc-chapter">
        <p className="kicker">Step 3 / Decode a receipt straight from public RPC</p>
        <h2>Transaction receipt check</h2>
        <p>
          Prefilled with the demo partial-harvest transaction. The receipt is fetched from a
          public Chain 97 RPC in your browser and decoded locally — this site&apos;s server is
          not involved.
        </p>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <input
            value={txInput}
            onChange={(e) => setTxInput(e.target.value)}
            aria-label="Transaction hash"
            style={{ flex: '1 1 320px', minWidth: 0, padding: '0.55rem 0.7rem' }}
          />
          <button type="button" className="launch pressable" onClick={checkTx} disabled={busy}>
            {busy ? 'Checking…' : 'Decode receipt'}
          </button>
        </div>
        {txError ? <p style={{ marginTop: '0.8rem' }}><strong>{txError}</strong></p> : null}
        {txResult ? (
          <div className="doc-cards" style={{ marginTop: '1rem' }}>
            <article className="doc-card">
              <h3 style={{ marginTop: 0 }}>
                {txResult.status} · block {txResult.blockNumber.toLocaleString('en-US')}
              </h3>
              {txResult.events.length > 0 ? (
                <ul style={{ marginBottom: 0 }}>
                  {txResult.events.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              ) : (
                <p style={{ marginBottom: 0 }}>No NoirYield vault events in this receipt.</p>
              )}
            </article>
          </div>
        ) : null}
      </section>
    </div>
  );
}
