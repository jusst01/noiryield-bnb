'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Coins,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { formatEther, parseEther } from 'viem';
import { useNoirYield } from '@/lib/wallet-providers';
import {
  BSC_TESTNET_CHAIN_ID,
  DEMO_USDC_ABI,
  NOIR_YIELD_ERC20_VAULT_ABI,
  getUsdcVaultConfig,
} from '@/lib/vault-config';
import {
  createShieldedNote,
  serializeNoteBackup,
  shortHex,
  type ShieldedNote,
} from '@/lib/zk-prover';
import forkZapData from '../../../../evidence/mainnet-fork-zap-proof.json';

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
  const [sponsorReady, setSponsorReady] = useState<boolean | null>(null);
  const [mintedNote, setMintedNote] = useState<ShieldedNote | null>(null);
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
    fetch('/api/testnet-usdc-demo')
      .then((r) => r.json())
      .then((j: { sponsorConfigured?: boolean }) => {
        if (typeof j.sponsorConfigured === 'boolean') setSponsorReady(j.sponsorConfigured);
      })
      .catch(() => {});
  }, [loadStats]);

  const handleSponsoredDemo = async () => {
    setFeedback(null);
    setBusy('sponsor');
    try {
      const amtNum = Number(depositAmt);
      if (!Number.isFinite(amtNum) || amtNum < 1 || amtNum > 100) {
        throw new Error('Enter a demo amount between 1 and 100 dUSDC.');
      }
      const amtWei = parseEther(amtNum.toFixed(4));
      const draft = createShieldedNote({
        domain: BigInt(cfg.domain),
        shares: amtWei,
        leafIndex: stats?.nextLeafIndex ?? 0,
        depositAssetsWei: amtWei,
        label: 'dUSDC Sponsored Demo Deposit',
      });

      const res = await fetch('/api/testnet-usdc-demo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          preCommitment: draft.preCommitment.toString(),
          amountTokens: amtNum,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        txHash?: string;
        leafIndex?: number | null;
        shares?: string | null;
        assets?: string | null;
        message?: string;
      };
      if (!res.ok || !json.ok || !json.txHash) {
        throw new Error(json.message ?? `Sponsored dUSDC demo failed (HTTP ${res.status}).`);
      }

      const confirmed = createShieldedNote({
        spendSecret: draft.spendSecret,
        noteSalt: draft.noteSalt,
        domain: BigInt(cfg.domain),
        shares: json.shares ? BigInt(json.shares) : amtWei,
        leafIndex: json.leafIndex ?? stats?.nextLeafIndex ?? 0,
        source: 'judge_relay',
        depositAssetsWei: json.assets ? BigInt(json.assets) : amtWei,
        depositTxHash: json.txHash,
        label: `dUSDC Sponsored #${json.leafIndex ?? '?'}`,
      });
      setMintedNote(confirmed);
      setFeedback({
        type: 'ok',
        text: `Sponsored ${amtNum} dUSDC deposited (0 wallet, 0 user gas, 0B secret sent · leaf #${confirmed.leafIndex}). Download your note backup below!`,
        txHash: json.txHash,
      });
      void loadStats();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Sponsored demo deposit failed.',
      });
    } finally {
      setBusy(null);
    }
  };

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
      setMintedNote(note);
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

  const downloadNote = () => {
    if (!mintedNote) return;
    const blob = new Blob([serializeNoteBackup([mintedNote])], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `noiryield-dusdc-note-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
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
              Try a zero-wallet <strong>1-Click Sponsored dUSDC Deposit</strong> right below (uses
              the same BN254 Groth16 circuits &amp; Chain 97 sponsor relayer — no MetaMask needed,
              0B secret sent). For real ZEC → Mainnet yield, switch to the{' '}
              <strong>Mainnet Stablecoins (56)</strong> tab or <strong>Private ZEC Zap</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={onJumpToBridge}
            className="ny-btn ny-btn-secondary inline-flex items-center gap-1.5 whitespace-nowrap px-4 py-2 text-xs"
          >
            Private ZEC Zap (Mainnet) <ArrowRight size={14} aria-hidden="true" />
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

        {/* Primary Zero-Wallet Action Bar + Optional Wallet Controls */}
        <div className="mt-5 flex flex-wrap items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <input
            type="number"
            min="1"
            max="100"
            step="1"
            value={depositAmt}
            onChange={(e) => setDepositAmt(e.target.value)}
            aria-label="dUSDC deposit amount"
            className="ny-input ny-num w-24 px-3 py-2 font-mono text-sm"
          />
          <button
            type="button"
            disabled={busy !== null || sponsorReady === false}
            onClick={handleSponsoredDemo}
            className="ny-btn ny-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
          >
            {busy === 'sponsor' ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Sparkles size={14} aria-hidden="true" />
            )}
            1-Click Sponsored dUSDC Deposit (No Wallet)
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleFaucet}
            className="ny-btn ny-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs"
          >
            {busy === 'faucet' ? <Loader2 size={14} className="animate-spin" /> : null}
            Wallet: Faucet 1,000 dUSDC
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleDeposit}
            className="ny-btn ny-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs"
          >
            {busy === 'deposit' ? <Loader2 size={14} className="animate-spin" /> : null}
            Wallet: Approve &amp; Deposit
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={loadStats}
            className="ny-btn ny-btn-ghost inline-flex items-center gap-1 px-2.5 py-2 text-xs"
            aria-label="Refresh dUSDC vault state"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
          {stats?.userBalance !== null && stats?.userBalance !== undefined ? (
            <span className="ml-auto text-xs text-[var(--text-secondary)]">
              Wallet: <strong>{stats.userBalance} dUSDC</strong>
            </span>
          ) : null}
        </div>

        {mintedNote && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] px-3.5 py-2 text-xs">
            <span className="text-[var(--status-verified-text)]">
              <strong>Note minted in Browser RAM:</strong> leaf #{mintedNote.leafIndex} (
              <code>{shortHex(mintedNote.preCommitment, 8, 6)}</code>)
            </span>
            <button
              type="button"
              onClick={downloadNote}
              className="ny-btn ny-btn-secondary min-h-7 px-2.5 py-1 text-[11px]"
            >
              <Download size={12} aria-hidden="true" /> Download Note .json
            </button>
          </div>
        )}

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

      {/* Live BSC Mainnet 4-Market Fork Proof Card */}
      <section className="ny-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck size={17} className="text-[var(--status-verified-text)]" aria-hidden="true" />
          <h3 className="text-base font-semibold text-[var(--text-primary)]">
            BSC Mainnet Fork Verification — 4/4 Real Venus Markets
          </h3>
          <span className="ny-badge ny-badge-verified">
            BLOCK #{forkZapData.forkBlockNumber.toLocaleString('en-US')}
          </span>
        </div>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          BSC Testnet Venus <code>vUSDC/vUSDT</code> supply rate is <code>0</code>, so Chain 97 uses{' '}
          <code>DemoBEP20USDC</code> + <code>MockVenusVTokenERC20</code>. To verify real Mainnet
          compatibility with zero funds spent, replay <code>{forkZapData.replayCommand}</code>:
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {forkZapData.markets.map((m) => (
            <div
              key={m.yieldToken}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-xs"
            >
              <div className="flex items-center justify-between gap-2 font-semibold text-[var(--text-primary)]">
                <span>{m.market}</span>
                <span className="shrink-0 text-[var(--status-verified-text)]">
                  <CheckCircle2 size={13} className="mr-1 inline" /> {m.status}
                </span>
              </div>
              <div className="mt-2 space-y-1 text-[var(--text-secondary)]">
                <div>
                  CREATE2 Box: <code>{shortHex(m.predictedCreate2Box)}</code> · idle after sweep:{' '}
                  <strong>{m.boxIdleBalanceAfterSweep}</strong>
                </div>
                <div>
                  Yield Token: <code>{shortHex(m.yieldToken)}</code> ({m.adapterKind.toUpperCase()})
                </div>
                <div>
                  Deposit: <strong>{m.depositAmountFormatted}</strong> · exit out:{' '}
                  <strong>{Number(m.totalRecipientOutFormatted).toFixed(6)}</strong> · remShares:{' '}
                  <code>{m.remainingShares}</code>
                </div>
                <div>
                  Gas — sweep: <code>{m.sweepAndDepositGas}</code> · harvest:{' '}
                  <code>{m.partialHarvestGas}</code> · exit: <code>{m.fullExitGas}</code>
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
          <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <div className="text-[var(--text-muted)]">NoirYieldERC20Vault (Sourcify exact_match)</div>
            <a
              href={`${explorer}/address/${vaultAddr}`}
              target="_blank"
              rel="noreferrer"
              className="mt-0.5 inline-flex items-center gap-1 text-[var(--accent-primary)] hover:underline"
            >
              <code>{vaultAddr}</code> <ExternalLink size={11} />
            </a>
          </div>
          <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <div className="text-[var(--text-muted)]">VenusERC20Adapter (Sourcify exact_match)</div>
            <a
              href={`${explorer}/address/${adapterAddr}`}
              target="_blank"
              rel="noreferrer"
              className="mt-0.5 inline-flex items-center gap-1 text-[var(--accent-primary)] hover:underline"
            >
              <code>{adapterAddr}</code> <ExternalLink size={11} />
            </a>
          </div>
        </div>
        {demo ? (
          <div className="mt-3 space-y-1.5 text-xs text-[var(--text-secondary)]">
            <div>
              Deposit 100 dUSDC:{' '}
              <a href={`${explorer}/tx/${demo.deposit.txHash}`} target="_blank" rel="noreferrer" className="text-[var(--accent-primary)] hover:underline">
                <code>{shortHex(demo.deposit.txHash)}</code>
              </a>
            </div>
            <div>
              Yield Epoch (+3.77 dUSDC):{' '}
              <a href={`${explorer}/tx/${demo.donateYield.txHash}`} target="_blank" rel="noreferrer" className="text-[var(--accent-primary)] hover:underline">
                <code>{shortHex(demo.donateYield.txHash)}</code>
              </a>
            </div>
            <div>
              30% Partial Harvest (50 bps fee = {Number(demo.partialHarvest.relayerFeeFormatted).toFixed(4)} dUSDC):{' '}
              <a href={`${explorer}/tx/${demo.partialHarvest.txHash}`} target="_blank" rel="noreferrer" className="text-[var(--accent-primary)] hover:underline">
                <code>{shortHex(demo.partialHarvest.txHash)}</code>
              </a>
            </div>
            <div>
              Full Exit ({Number(demo.fullExit.assetsOutFormatted).toFixed(4)} dUSDC → fresh wallet):{' '}
              <a href={`${explorer}/tx/${demo.fullExit.txHash}`} target="_blank" rel="noreferrer" className="text-[var(--accent-primary)] hover:underline">
                <code>{shortHex(demo.fullExit.txHash)}</code>
              </a>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
