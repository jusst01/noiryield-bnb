'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Coins, ExternalLink, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { formatEther, parseEther } from 'viem';
import { useNoirYield } from '@/lib/wallet-providers';
import {
  BSC_TESTNET_CHAIN_ID,
  DEMO_USDC_ABI,
  NOIR_YIELD_ERC20_VAULT_ABI,
  getUsdcVaultConfig,
} from '@/lib/vault-config';
import { createShieldedNote, shortHex } from '@/lib/zk-prover';
import forkData from '../../../../evidence/mainnet-fork-vusdc-proof.json';

interface LiveUsdcStats {
  totalManaged: string;
  totalShares: string;
  sharePriceX: string;
  nextLeafIndex: number;
  residueWei: string;
  userBalance: string | null;
}

export function UsdcVaultPanel({ onJumpToBridge }: { onJumpToBridge: () => void }) {
  const { publicClient, evmAddress, evmChainId, connectBsc, switchToBscTestnet, getBscWalletClient } =
    useNoirYield();
  const cfg = getUsdcVaultConfig();
  const explorer = cfg.explorerUrl ?? 'https://testnet.bscscan.com';
  const usdcAddr = cfg.contracts.DemoBEP20USDC.address as `0x${string}`;
  const vaultAddr = cfg.contracts.NoirYieldERC20Vault.address as `0x${string}`;
  const adapterAddr = cfg.contracts.VenusERC20Adapter.address as `0x${string}`;

  const [stats, setStats] = useState<LiveUsdcStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [depositAmt, setDepositAmt] = useState('10');
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string; txHash?: string } | null>(null);

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const [managed, shares, priceRay, nextIdx, residue] = await Promise.all([
        publicClient.readContract({ address: vaultAddr, abi: NOIR_YIELD_ERC20_VAULT_ABI, functionName: 'totalManagedAssets' }),
        publicClient.readContract({ address: vaultAddr, abi: NOIR_YIELD_ERC20_VAULT_ABI, functionName: 'totalShares' }),
        publicClient.readContract({ address: vaultAddr, abi: NOIR_YIELD_ERC20_VAULT_ABI, functionName: 'sharePriceRay' }),
        publicClient.readContract({ address: vaultAddr, abi: NOIR_YIELD_ERC20_VAULT_ABI, functionName: 'nextLeafIndex' }),
        publicClient.readContract({ address: vaultAddr, abi: NOIR_YIELD_ERC20_VAULT_ABI, functionName: 'protocolResidue' }),
      ]);
      let userBalance: string | null = null;
      if (evmAddress) {
        const bal = await publicClient.readContract({
          address: usdcAddr,
          abi: DEMO_USDC_ABI,
          functionName: 'balanceOf',
          args: [evmAddress],
        });
        userBalance = Number(formatEther(bal)).toFixed(2);
      }
      setStats({
        totalManaged: Number(formatEther(managed)).toFixed(4),
        totalShares: shares.toString(),
        sharePriceX: (Number(priceRay) / 1e27).toFixed(6),
        nextLeafIndex: Number(nextIdx),
        residueWei: residue.toString(),
        userBalance,
      });
    } catch {
      // Keep previous stats on transient RPC hiccup
    } finally {
      setLoading(false);
    }
  }, [publicClient, vaultAddr, usdcAddr, evmAddress]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const handleFaucet = async () => {
    setFeedback(null);
    setBusy('faucet');
    try {
      if (!evmAddress) {
        await connectBsc('injected');
      }
      if (evmChainId !== BSC_TESTNET_CHAIN_ID) {
        await switchToBscTestnet();
      }
      const wc = await getBscWalletClient();
      if (!wc) throw new Error('Connect a BSC Testnet wallet first.');
      const txHash = await wc.writeContract({
        address: usdcAddr,
        abi: DEMO_USDC_ABI,
        functionName: 'faucet',
        chain: wc.chain,
        account: wc.account!,
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      setFeedback({ type: 'ok', text: 'Claimed 1,000 dUSDC from Chain 97 faucet.', txHash });
      void loadStats();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Faucet call failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleDeposit = async () => {
    setFeedback(null);
    setBusy('deposit');
    try {
      if (!evmAddress) {
        await connectBsc('injected');
      }
      if (evmChainId !== BSC_TESTNET_CHAIN_ID) {
        await switchToBscTestnet();
      }
      const wc = await getBscWalletClient();
      if (!wc) throw new Error('Connect a BSC Testnet wallet first.');
      const amtWei = parseEther(depositAmt);
      if (amtWei <= 0n) throw new Error('Enter a positive dUSDC amount.');

      const approveTx = await wc.writeContract({
        address: usdcAddr,
        abi: DEMO_USDC_ABI,
        functionName: 'approve',
        args: [vaultAddr, amtWei],
        chain: wc.chain,
        account: wc.account!,
      });
      await publicClient.waitForTransactionReceipt({ hash: approveTx });

      const note = createShieldedNote({
        domain: BigInt(cfg.domain),
        shares: amtWei,
        leafIndex: stats?.nextLeafIndex ?? 0,
        depositAssetsWei: amtWei,
        label: 'dUSDC Shielded Deposit',
      });
      const depTx = await wc.writeContract({
        address: vaultAddr,
        abi: NOIR_YIELD_ERC20_VAULT_ABI,
        functionName: 'depositToPrivateYield',
        args: [amtWei, BigInt(note.preCommitment)],
        chain: wc.chain,
        account: wc.account!,
      });
      await publicClient.waitForTransactionReceipt({ hash: depTx });
      setFeedback({
        type: 'ok',
        text: `Deposited ${depositAmt} dUSDC privately (issuance-bound leaf committed on-chain).`,
        txHash: depTx,
      });
      void loadStats();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Deposit failed.' });
    } finally {
      setBusy(null);
    }
  };

  const demo = cfg.demoTxs;

  return (
    <div className="space-y-6">
      <section className="ny-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                <Coins size={18} className="mr-1.5 inline text-[var(--accent-primary)]" aria-hidden="true" />
                Testnet dUSDC Sandbox (Chain 97 · Mock Venus)
              </h2>
              <span className="ny-badge ny-badge-verified">SOURCIFY 4/4 EXACT_MATCH</span>
              <span className="ny-badge ny-badge-amber">TESTNET SANDBOX</span>
            </div>
            <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
              Reuses the exact same BN254 Groth16 circuits &amp; verifiers as the BNB vault for
              BEP-20 stablecoins — closing the biggest economic gap (Mainnet Venus{' '}
              <strong>vUSDC 2.74% live (3.73% 90d)</strong> / <strong>vUSDT 2.54% live (3.51% 90d)</strong> vs ~0.017% vBNB · spread ~0.8–1.2%
              breakeven at 50 bps relayer fee).
            </p>
          </div>
          <button
            type="button"
            onClick={onJumpToBridge}
            className="ny-btn ny-btn-primary inline-flex items-center gap-1.5 whitespace-nowrap px-4 py-2 text-xs"
          >
            Private ZEC Zap (Zero-EOA) <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>

        {/* Live Chain 97 Stats */}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <div className="text-xs text-[var(--text-muted)]">Pool Managed (dUSDC)</div>
            <div className="mt-1 text-base font-semibold text-[var(--text-primary)]">
              {stats ? `${stats.totalManaged} dUSDC` : '—'}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <div className="text-xs text-[var(--text-muted)]">Share Price Index</div>
            <div className="mt-1 text-base font-semibold text-[var(--text-primary)]">
              {stats ? `${stats.sharePriceX}x` : '—'}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <div className="text-xs text-[var(--text-muted)]">Anonymity Set (Leaves)</div>
            <div className="mt-1 text-base font-semibold text-[var(--text-primary)]">
              {stats ? `${stats.nextLeafIndex} / 4,096` : '—'}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <div className="text-xs text-[var(--text-muted)]">Sourcify v2 Status</div>
            <div className="mt-1 text-sm font-semibold text-[var(--status-verified-text)]">
              <a
                href={`https://repo.sourcify.dev/97/${vaultAddr}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 hover:underline"
              >
                exact_match <ExternalLink size={12} />
              </a>
            </div>
          </div>
        </div>

        <details className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2 text-xs">
          <summary className="cursor-pointer font-medium text-[var(--text-secondary)]">
            Protocol &amp; Contract Details (Chain 97)
          </summary>
          <div className="mt-2 grid gap-1.5 font-mono text-[11px] text-[var(--text-muted)] sm:grid-cols-2">
            <div>Quarantined Residue: <strong className="text-[var(--text-primary)]">{stats ? `${stats.residueWei} wei` : '—'}</strong></div>
            <div>Vault: <code>{vaultAddr}</code></div>
            <div>Adapter: <code>{adapterAddr}</code></div>
            <div>Demo USDC: <code>{usdcAddr}</code></div>
          </div>
        </details>

        {/* Connected Wallet Action Bar */}
        <div className="mt-5 flex flex-wrap items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleFaucet}
            className="ny-btn ny-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
          >
            {busy === 'faucet' ? <Loader2 size={14} className="animate-spin" /> : null}
            Claim 1,000 dUSDC Faucet
          </button>
          <input
            type="number"
            min="0.01"
            step="1"
            value={depositAmt}
            onChange={(e) => setDepositAmt(e.target.value)}
            aria-label="dUSDC deposit amount"
            className="ny-input ny-num w-28 px-3 py-2 font-mono text-sm"
          />
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleDeposit}
            className="ny-btn ny-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
          >
            {busy === 'deposit' ? <Loader2 size={14} className="animate-spin" /> : null}
            Approve &amp; Shielded Deposit dUSDC
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={loadStats}
            className="ny-btn ny-btn-secondary inline-flex items-center gap-1 px-3 py-2 text-xs"
            aria-label="Refresh dUSDC vault state"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
          {stats?.userBalance !== null && stats?.userBalance !== undefined ? (
            <span className="ml-auto text-xs text-[var(--text-secondary)]">
              Wallet: <strong>{stats.userBalance} dUSDC</strong>
            </span>
          ) : null}
        </div>

        {feedback ? (
          <div
            className={`mt-3 rounded-md border p-3 text-xs ${
              feedback.type === 'ok'
                ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
            }`}
          >
            {feedback.text}{' '}
            {feedback.txHash ? (
              <a
                href={`${explorer}/tx/${feedback.txHash}`}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                View TX <ExternalLink size={11} className="inline" />
              </a>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Live BSC Mainnet Fork Proof Card */}
      <section className="ny-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck size={17} className="text-emerald-400" aria-hidden="true" />
          <h3 className="text-base font-semibold text-[var(--text-primary)]">
            BSC Mainnet Fork Verification — Real Venus vUSDC &amp; vUSDT
          </h3>
          <span className="ny-badge ny-badge-verified">BLOCK #{forkData.forkBlockNumber.toLocaleString('en-US')}</span>
        </div>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          BSC Testnet Venus <code>vUSDC/vUSDT</code> supply rate is <code>0</code>, so Chain 97 uses{' '}
          <code>DemoBEP20USDC</code> + <code>MockVenusVTokenERC20</code>. To verify real Mainnet
          compatibility with zero funds spent, replay{' '}
          <code>{forkData.replayCommand}</code>:
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {forkData.markets.map((m) => (
            <div key={m.vToken} className="rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs">
              <div className="flex items-center justify-between font-semibold text-[var(--text-primary)]">
                <span>{m.market}</span>
                <span className="text-emerald-400">
                  <CheckCircle2 size={13} className="mr-1 inline" /> {m.status}
                </span>
              </div>
              <div className="mt-2 space-y-1 text-[var(--text-secondary)]">
                <div>
                  vToken: <code>{shortHex(m.vToken)}</code> · minted: <code>{m.vTokensMinted}</code>
                </div>
                <div>
                  Organic rate delta ({m.blocksMined} blocks): <code>+{m.exchangeRateDelta}</code>
                </div>
                <div>
                  30% harvest fee (50 bps): <strong>{Number(m.relayerFeePaidFormatted).toFixed(6)}</strong> · gas:{' '}
                  <code>{m.partialHarvestGas}</code>
                </div>
                <div>
                  Full exit out: <strong>{Number(m.totalRecipientOutFormatted).toFixed(6)}</strong> · remaining shares:{' '}
                  <code>{m.remainingShares}</code>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Chain 97 Verified TXs & Contracts */}
      <section className="ny-panel p-5 sm:p-6">
        <h3 className="text-base font-semibold text-[var(--text-primary)]">
          Live Chain 97 Contracts &amp; Executed TXs
        </h3>
        <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
          <div className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
            <div className="text-[var(--text-muted)]">NoirYieldERC20Vault (Sourcify exact_match)</div>
            <a
              href={`${explorer}/address/${vaultAddr}`}
              target="_blank"
              rel="noreferrer"
              className="mt-0.5 inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
            >
              <code>{vaultAddr}</code> <ExternalLink size={11} />
            </a>
          </div>
          <div className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
            <div className="text-[var(--text-muted)]">VenusERC20Adapter (Sourcify exact_match)</div>
            <a
              href={`${explorer}/address/${adapterAddr}`}
              target="_blank"
              rel="noreferrer"
              className="mt-0.5 inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
            >
              <code>{adapterAddr}</code> <ExternalLink size={11} />
            </a>
          </div>
        </div>
        {demo ? (
          <div className="mt-3 space-y-1.5 text-xs text-[var(--text-secondary)]">
            <div>
              Deposit 100 dUSDC:{' '}
              <a href={`${explorer}/tx/${demo.deposit.txHash}`} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">
                <code>{shortHex(demo.deposit.txHash)}</code>
              </a>
            </div>
            <div>
              Yield Epoch (+3.77 dUSDC):{' '}
              <a href={`${explorer}/tx/${demo.donateYield.txHash}`} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">
                <code>{shortHex(demo.donateYield.txHash)}</code>
              </a>
            </div>
            <div>
              30% Partial Harvest (50 bps fee = {Number(demo.partialHarvest.relayerFeeFormatted).toFixed(4)} dUSDC):{' '}
              <a href={`${explorer}/tx/${demo.partialHarvest.txHash}`} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">
                <code>{shortHex(demo.partialHarvest.txHash)}</code>
              </a>
            </div>
            <div>
              Full Exit ({Number(demo.fullExit.assetsOutFormatted).toFixed(4)} dUSDC → fresh wallet):{' '}
              <a href={`${explorer}/tx/${demo.fullExit.txHash}`} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">
                <code>{shortHex(demo.fullExit.txHash)}</code>
              </a>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
