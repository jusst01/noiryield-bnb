'use client';

import { useCallback, useEffect, useState } from 'react';
import { decodeEventLog } from 'viem';
import { poseidon2 } from 'poseidon-lite';
import {
  BSC_MAINNET_RPC_FALLBACKS,
  BSC_TESTNET_RPC_FALLBACKS,
  NOIR_YIELD_ERC20_VAULT_ABI,
  NOIR_YIELD_VAULT_ABI,
  NOIR_YIELD_ZAP_FACTORY_ABI,
  getMainnetDualVaults,
  type MainnetVaultId,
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

function formatUnit(wei: bigint, symbol: string): string {
  const whole = wei / 10n ** 18n;
  const frac = ((wei % 10n ** 18n) * 10n ** 6n) / 10n ** 18n;
  return `${whole}.${frac.toString().padStart(6, '0')} ${symbol}`;
}

async function rpcCall(
  rpcs: readonly string[],
  chainLabel: string,
  method: string,
  params: unknown[],
): Promise<unknown> {
  let lastErr: Error | null = null;
  for (const url of rpcs) {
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
  throw lastErr ?? new Error(`All ${chainLabel} RPC endpoints failed.`);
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
  const mainnetVaults = getMainnetDualVaults();
  const [networkMode, setNetworkMode] = useState<'testnet97' | 'mainnet56'>('mainnet56');
  const [mainnetVaultId, setMainnetVaultId] = useState<MainnetVaultId>('vhusdc-hub');
  const activeMainnetVault =
    mainnetVaults.find((v) => v.id === mainnetVaultId) ?? mainnetVaults[0]!;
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
    setSnapshot(null);
    setSnapError(null);
    setLeafResult(null);
    const url =
      networkMode === 'mainnet56'
        ? `/api/vault/merkle?vaultId=${encodeURIComponent(mainnetVaultId)}`
        : '/api/vault/merkle';
    fetch(url)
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
  }, [networkMode, mainnetVaultId]);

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
      const rpcs =
        networkMode === 'mainnet56' ? BSC_MAINNET_RPC_FALLBACKS : BSC_TESTNET_RPC_FALLBACKS;
      const chainLabel = networkMode === 'mainnet56' ? 'Chain 56' : 'Chain 97';
      const unitSymbol =
        networkMode === 'mainnet56' ? activeMainnetVault.assetSymbol : 'tBNB';
      const receipt = (await rpcCall(rpcs, chainLabel, 'eth_getTransactionReceipt', [hash])) as {
        status: string;
        blockNumber: string;
        logs: Array<{ address: string; data: `0x${string}`; topics: `0x${string}`[] }>;
      } | null;
      if (!receipt) throw new Error(`Transaction not found on ${chainLabel}.`);
      const events: string[] = [];
      for (const log of receipt.logs) {
        let matched = false;
        if (networkMode === 'mainnet56') {
          try {
            const z = decodeEventLog({
              abi: NOIR_YIELD_ZAP_FACTORY_ABI,
              data: log.data,
              topics: log.topics as [`0x${string}`, ...`0x${string}`[]],
            });
            if (z.eventName === 'ZapDeposited') {
              events.push(
                `ZapDeposited · box=${z.args.box} · leafIndex=${z.args.leafIndex} · amount=${formatUnit(z.args.amount, unitSymbol)}`,
              );
              matched = true;
            }
          } catch {
            // try vault abi
          }
          if (!matched) {
            try {
              const d = decodeEventLog({
                abi: NOIR_YIELD_ERC20_VAULT_ABI,
                data: log.data,
                topics: log.topics as [`0x${string}`, ...`0x${string}`[]],
              });
              if (d.eventName === 'PrivateYieldDeposit') {
                events.push(
                  `PrivateYieldDeposit · leafIndex=${d.args.leafIndex} · assets=${formatUnit(d.args.assets, unitSymbol)}`,
                );
                matched = true;
              } else if (d.eventName === 'PrivateYieldExit') {
                events.push(
                  `PrivateYieldExit · assetsOut=${formatUnit(d.args.assetsOut, unitSymbol)} · relayerFee=${formatUnit(d.args.relayerFee, unitSymbol)} · changeNote=${d.args.hasChangeNote ? `yes (leaf ${d.args.changeLeafIndex})` : 'no (full exit)'}`,
                );
                matched = true;
              }
            } catch {
              // ignore
            }
          }
          if (matched) continue;
        }
        try {
          const decoded = decodeEventLog({
            abi: NOIR_YIELD_VAULT_ABI,
            data: log.data,
            topics: log.topics as [`0x${string}`, ...`0x${string}`[]],
          });
          if (decoded.eventName === 'PrivateYieldDeposit') {
            events.push(
              `PrivateYieldDeposit · leafIndex=${decoded.args.leafIndex} · assets=${formatUnit(decoded.args.assets, unitSymbol)}`,
            );
          } else if (decoded.eventName === 'PrivateYieldExit') {
            events.push(
              `PrivateYieldExit · assetsOut=${formatUnit(decoded.args.assetsOut, unitSymbol)} · relayerFee=${formatUnit(decoded.args.relayerFee, unitSymbol)} · changeNote=${decoded.args.hasChangeNote ? `yes (leaf ${decoded.args.changeLeafIndex})` : 'no (full exit)'}`,
            );
          } else if (decoded.eventName === 'YieldDonated') {
            events.push(`YieldDonated · assets=${formatUnit(decoded.args.assets, unitSymbol)}`);
          } else if (decoded.eventName === 'AtomicYieldLockSettled') {
            events.push(
              `AtomicYieldLockSettled · leafIndex=${decoded.args.leafIndex} · assets=${formatUnit(decoded.args.assets, unitSymbol)}`,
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
  }, [txInput, networkMode, activeMainnetVault.assetSymbol]);

  return (
    <div>
      <section className="doc-chapter">
        <p className="kicker">Select network &amp; vault</p>
        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className={networkMode === 'mainnet56' ? 'launch pressable' : 'btn-outline pressable'}
            onClick={() => setNetworkMode('mainnet56')}
          >
            BSC Mainnet (Chain 56)
          </button>
          <button
            type="button"
            className={networkMode === 'testnet97' ? 'launch pressable' : 'btn-outline pressable'}
            onClick={() => setNetworkMode('testnet97')}
          >
            BSC Testnet (Chain 97 · vBNB)
          </button>
          {networkMode === 'mainnet56' ? (
            <select
              aria-label="Select Chain 56 vault"
              value={mainnetVaultId}
              onChange={(e) => setMainnetVaultId(e.target.value as MainnetVaultId)}
              style={{ padding: '0.5rem 0.7rem' }}
            >
              {mainnetVaults.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.assetSymbol})
                </option>
              ))}
            </select>
          ) : null}
        </div>
      </section>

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
          Paste any transaction hash on{' '}
          <strong>{networkMode === 'mainnet56' ? 'BSC Mainnet (Chain 56)' : 'BSC Testnet (Chain 97)'}</strong>.
          The receipt is fetched directly from public RPC in your browser and decoded locally —
          this site&apos;s server is not involved.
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
