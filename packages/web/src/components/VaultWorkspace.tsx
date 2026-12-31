'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  ArrowDownToLine,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Loader2,
  Play,
  QrCode,
  RefreshCw,
  Shield,
  Sparkles,
  Upload,
  Wallet,
} from 'lucide-react';
import { decodeEventLog, keccak256, parseEther, toBytes, zeroAddress } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { useNoirYield } from '@/lib/wallet-providers';
import {
  BSC_TESTNET_CHAIN_ID,
  JUDGE_RELAY_LIMITS,
  NOIR_YIELD_VAULT_ABI,
} from '@/lib/vault-config';
import { PlainIntro, SuccessCheck, ThinkingOrbs } from '@/components/ui/primitives';
import { UsdcVaultPanel } from '@/components/UsdcVaultPanel';
import { MainnetDualVaultPanel } from '@/components/MainnetDualVaultPanel';
import type { MainnetVaultId } from '@/lib/vault-config';
import {
  PoseidonMerkleTree,
  createShieldedNote,
  formatWeiToBnb,
  generateSpendProofInBrowser,
  parseNoteBackup,
  serializeNoteBackup,
  shortHex,
  type ShieldedNote,
  type WithdrawExtData,
} from '@/lib/zk-prover';

interface FlowStepStatus {
  id: 'deposit' | 'yield' | 'harvest' | 'exit';
  label: string;
  bscScanSees: string;
  state: 'idle' | 'running' | 'done' | 'error';
  detail?: string;
  txHash?: string;
  timingMs?: number;
}

const INITIAL_FLOW_STEPS: FlowStepStatus[] = [
  {
    id: 'deposit',
    label: 'Fixed-Ticket Shielded Deposit (0.001 tBNB)',
    bscScanSees:
      'BscScan sees: Shared Sponsor Relayer + standard 0.001 ticket + opaque commitment (0 personal wallet, 0 ZEC link)',
    state: 'idle',
  },
  {
    id: 'yield',
    label: 'Venus vBNB Yield Epoch',
    bscScanSees:
      'BscScan sees: Pooled Venus share-price growth (individual balance hidden)',
    state: 'idle',
  },
  {
    id: 'harvest',
    label: '30% Partial Harvest → ZEC Route (Groth16)',
    bscScanSees:
      'BscScan sees: Nullifier + exitMode=1 (zecMemoHash) via Sponsor Relayer; 70% principal stays hidden in change-note',
    state: 'idle',
  },
  {
    id: 'exit',
    label: 'Full Private Exit → ZEC Route (Groth16)',
    bscScanSees:
      'BscScan sees: Unlinked nullifier + exitMode=1 (zecMemoHash) to 1-time settlement addr (0 link to Stage 1 leaf)',
    state: 'idle',
  },
];

export function VaultWorkspace({
  workspaceMode,
  onJumpToTab,
}: {
  workspaceMode?: 'mainnet' | 'sandbox';
  onJumpToTab: (tab: 'vault' | 'bridge' | 'audit' | 'attack') => void;
}) {
  const {
    vaultConfig,
    publicClient,
    telemetry,
    refreshTelemetry,
    zcashSnapshot,
    zcashAdapterKind,
    zcashNoirDetected,
    walletConnectConfigured,
    walletConnectUri,
    zcashConnecting,
    zcashError,
    connectZcash,
    disconnectZcash,
    evmAddress,
    evmChainId,
    evmProviderName,
    hasNoirEvm,
    hasInjectedEvm,
    evmConnecting,
    evmError,
    connectBsc,
    disconnectBsc,
    switchToBscTestnet,
    getBscWalletClient,
    notes,
    activeNotes,
    selectedNoteId,
    setSelectedNoteId,
    merkleTree,
    simulatedYieldBps,
    setSimulatedYieldBps,
    addNote,
    replaceNotes,
    markNoteSpent,
    resyncMerkleRoot,
    boundOneClickQuote,
    setBoundOneClickQuote,
    setLastSpendProof,
    pushActivity,
  } = useNoirYield();

  const searchParams = useSearchParams();
  const poolParam = searchParams.get('pool')?.toLowerCase() ?? null;
  const demoParam = searchParams.get('demo');
  const initialPool: 'MAINNET_USDC' | 'BNB' | 'DUSDC' =
    workspaceMode === 'mainnet'
      ? 'MAINNET_USDC'
      : workspaceMode === 'sandbox'
        ? poolParam === 'dusdc'
          ? 'DUSDC'
          : 'BNB'
        : demoParam === '1' || poolParam === 'bnb'
          ? 'BNB'
          : poolParam === 'dusdc'
            ? 'DUSDC'
            : 'MAINNET_USDC';
  const initialMainnetVaultId: MainnetVaultId =
    poolParam === 'vusdc'
      ? 'vusdc-core'
      : poolParam === 'vusdt'
        ? 'vusdt-core'
        : poolParam === 'vhusdc'
          ? 'vhusdc-hub'
          : 'vhusdt-hub';

  const [selectedPool, setSelectedPool] = useState<'MAINNET_USDC' | 'BNB' | 'DUSDC'>(initialPool);
  const [mainnetVaultId, setMainnetVaultId] = useState<MainnetVaultId>(initialMainnetVaultId);

  useEffect(() => {
    if (workspaceMode === 'mainnet') {
      setSelectedPool('MAINNET_USDC');
      if (poolParam === 'vusdc') setMainnetVaultId('vusdc-core');
      else if (poolParam === 'vusdt') setMainnetVaultId('vusdt-core');
      else if (poolParam === 'vhusdc') setMainnetVaultId('vhusdc-hub');
      else if (poolParam === 'vhusdt') setMainnetVaultId('vhusdt-hub');
      return;
    }
    if (workspaceMode === 'sandbox') {
      setSelectedPool(poolParam === 'dusdc' ? 'DUSDC' : 'BNB');
      return;
    }
    if (demoParam === '1' || poolParam === 'bnb') {
      setSelectedPool('BNB');
    } else if (poolParam === 'dusdc') {
      setSelectedPool('DUSDC');
    } else if (poolParam === 'vhusdc') {
      setSelectedPool('MAINNET_USDC');
      setMainnetVaultId('vhusdc-hub');
    } else if (poolParam === 'vusdc') {
      setSelectedPool('MAINNET_USDC');
      setMainnetVaultId('vusdc-core');
    } else if (poolParam === 'vusdt') {
      setSelectedPool('MAINNET_USDC');
      setMainnetVaultId('vusdt-core');
    } else if (poolParam === 'vhusdt') {
      setSelectedPool('MAINNET_USDC');
      setMainnetVaultId('vhusdt-hub');
    }
  }, [demoParam, poolParam, workspaceMode]);
  const [vaultView, setVaultView] = useState<'demo' | 'manual' | 'wallets'>('demo');
  const [flowSteps, setFlowSteps] = useState<FlowStepStatus[]>(INITIAL_FLOW_STEPS);
  const [flowRunning, setFlowRunning] = useState(false);
  const [flowBanner, setFlowBanner] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const [depositBnb, setDepositBnb] = useState('0.001');
  const [depositing, setDepositing] = useState(false);

  const [harvestPct, setHarvestPct] = useState(30);
  const [exitMode, setExitMode] = useState<0 | 1>(0);
  const [recipientAddress, setRecipientAddress] = useState<string>('');
  const [ephemeralRecipient, setEphemeralRecipient] = useState<{
    address: string;
    privateKey: `0x${string}`;
  } | null>(null);
  const [copiedEphemeralKey, setCopiedEphemeralKey] = useState(false);
  const [provingHarvest, setProvingHarvest] = useState(false);

  useEffect(() => {
    const pk = generatePrivateKey();
    const fresh = privateKeyToAccount(pk);
    setRecipientAddress(fresh.address);
    setEphemeralRecipient({ address: fresh.address, privateKey: pk });
  }, []);
  const [harvestStatus, setHarvestStatus] = useState<{
    type: 'ok' | 'error';
    text: string;
    txHash?: string;
    provingMs?: number;
    verifyMs?: number;
  } | null>(null);

  const [revealViewingKeys, setRevealViewingKeys] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(
    null,
  );
  const [syncingRoot, setSyncingRoot] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedNote = useMemo(() => {
    const exact = notes.find((n) => n.id === selectedNoteId);
    if (exact && exact.status === 'active') return exact;
    return activeNotes[0] ?? null;
  }, [activeNotes, notes, selectedNoteId]);

  const harvestPreview = useMemo(() => {
    if (!selectedNote) return null;
    const withdrawnShares =
      harvestPct >= 100
        ? selectedNote.shares
        : (selectedNote.shares * BigInt(harvestPct)) / 100n;
    const safeWithdrawn = withdrawnShares > 0n ? withdrawnShares : 1n;
    const changeShares = selectedNote.shares - safeWithdrawn;
    const sharePriceRay =
      telemetry.vault.sharePriceRay ??
      (10n ** 27n * BigInt(10_000 + simulatedYieldBps)) / 10_000n;
    const estimatedAssetsWei = (safeWithdrawn * sharePriceRay) / 10n ** 27n;
    return {
      withdrawnShares: safeWithdrawn,
      changeShares,
      isPartial: changeShares > 0n,
      estimatedAssetsWei,
    };
  }, [harvestPct, selectedNote, simulatedYieldBps, telemetry.vault.sharePriceRay]);

  const updateStep = (
    id: FlowStepStatus['id'],
    patch: Partial<Omit<FlowStepStatus, 'id'>>,
  ) => {
    setFlowSteps((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const generateFreshRecipient = () => {
    const pk = generatePrivateKey();
    const fresh = privateKeyToAccount(pk);
    setRecipientAddress(fresh.address);
    setEphemeralRecipient({ address: fresh.address, privateKey: pk });
    setCopiedEphemeralKey(false);
  };

  const handleCopyEphemeralKey = async () => {
    if (!ephemeralRecipient) return;
    try {
      await navigator.clipboard.writeText(ephemeralRecipient.privateKey);
      setCopiedEphemeralKey(true);
      window.setTimeout(() => setCopiedEphemeralKey(false), 1800);
    } catch {
      // Clipboard blocked in restricted browser
    }
  };

  const resolveOrFetchOneClickMemoHash = async (
    refundEvmAddress: string,
  ): Promise<`0x${string}`> => {
    if (boundOneClickQuote) {
      return boundOneClickQuote.zecMemoHash;
    }
    const zecRecipient =
      zcashSnapshot?.transparentAddress ?? 't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F';
    const res = await fetch('/api/oneclick/quote', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        direction: 'BNB_TO_ZEC',
        amount: '100000000000000000',
        recipient: zecRecipient,
        refundTo: refundEvmAddress,
        dry: true,
        slippageToleranceBps: 100,
      }),
    });
    const json = (await res.json()) as {
      direction?: string;
      originAsset?: string;
      destinationAsset?: string;
      quote?: Record<string, unknown>;
      message?: string;
    };
    if (!res.ok || !json.quote) {
      throw new Error(
        json.message ??
          'No 1Click ZEC exit quote is bound yet and auto-fetching a live BNB → ZEC quote failed. Open the Bridge Desk tab to fetch & bind a quote first.',
      );
    }
    const q = json.quote;
    const canonical = JSON.stringify({
      direction: json.direction ?? 'BNB_TO_ZEC',
      originAsset: json.originAsset,
      destinationAsset: json.destinationAsset,
      amountIn: q.amountIn,
      amountOut: q.amountOut,
      deadline: q.deadline,
    });
    const zecMemoHash = keccak256(toBytes(canonical));
    const amountInStr = String(q.amountInFormatted ?? q.amountIn ?? '0.1');
    const amountOutStr = String(q.amountOutFormatted ?? q.amountOut ?? '—');
    setBoundOneClickQuote({
      direction: 'BNB_TO_ZEC',
      amountIn: amountInStr,
      amountOut: amountOutStr,
      depositAddress: typeof q.depositAddress === 'string' ? q.depositAddress : null,
      zecMemoHash,
      summary: `BNB TO ZEC: ${amountInStr} → ${amountOutStr}`,
    });
    return zecMemoHash;
  };

  // Shared helper to create & deposit a shielded note (either via deployed vault / judge-relay or local pre-deploy WASM tree)
  const executeDeposit = async (amountWei: bigint, preferWallet = false): Promise<{
    note: ShieldedNote;
    treeAfter: PoseidonMerkleTree;
    txHash?: string;
    mode: 'live_wallet' | 'live_relay' | 'local_wasm';
  }> => {
    const domain = telemetry.vault.domain;
    const provisional = createShieldedNote({
      shares: amountWei, // Updated from on-chain PrivateYieldDeposit event when deployed
      domain,
      leafIndex: merkleTree.leaves.length,
      depositAssetsWei: amountWei,
      source: telemetry.vault.deployed ? (preferWallet ? 'wallet' : 'judge_relay') : 'local',
    });

    // 1. Live BSC Testnet deposit via connected user wallet
    if (telemetry.vault.deployed && vaultConfig.vaultAddress && preferWallet) {
      const walletClient = getBscWalletClient();
      if (!walletClient || !evmAddress) {
        throw new Error('Connect a BSC EVM wallet on Chain 97 first.');
      }
      if (evmChainId !== BSC_TESTNET_CHAIN_ID) {
        throw new Error('Switch your EVM wallet to BSC Testnet (Chain 97) before depositing.');
      }
      const txHash = await walletClient.writeContract({
        address: vaultConfig.vaultAddress,
        abi: NOIR_YIELD_VAULT_ABI,
        functionName: 'depositToPrivateYield',
        args: [provisional.preCommitment],
        value: amountWei,
        account: evmAddress,
        chain: undefined,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status !== 'success') {
        throw new Error(`depositToPrivateYield reverted (${txHash}).`);
      }

      let mintedShares = amountWei;
      let leafIndex = merkleTree.leaves.length;
      let issuanceId: bigint | undefined;
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== vaultConfig.vaultAddress.toLowerCase()) continue;
        try {
          const decoded = decodeEventLog({
            abi: NOIR_YIELD_VAULT_ABI,
            eventName: 'PrivateYieldDeposit',
            data: log.data,
            topics: log.topics,
          });
          mintedShares = decoded.args.shares;
          leafIndex = Number(decoded.args.leafIndex);
          issuanceId = decoded.args.issuanceId;
          break;
        } catch {
          // ignore non-matching logs
        }
      }

      const finalNote = createShieldedNote({
        spendSecret: provisional.spendSecret,
        noteSalt: provisional.noteSalt,
        issuanceId,
        shares: mintedShares,
        domain,
        leafIndex,
        depositAssetsWei: amountWei,
        depositTxHash: txHash,
        source: 'wallet',
        label: `Wallet Deposit #${leafIndex}`,
      });
      addNote(finalNote, false);
      const synced = await resyncMerkleRoot();
      pushActivity({
        kind: 'deposit',
        title: `Deposited ${formatWeiToBnb(amountWei, 4)} tBNB into NoirYieldVault`,
        detail: `Leaf #${leafIndex} minted ${mintedShares.toString()} shares (${synced.ok ? 'root synced' : 'resync pending'}).`,
        txHash,
        badge: 'LIVE BSC TESTNET',
      });
      return { note: finalNote, treeAfter: synced.tree, txHash, mode: 'live_wallet' };
    }

    // 2. Live BSC Testnet deposit via /api/judge-relay (sends ONLY public preCommitment — 0B secrets!)
    if (telemetry.vault.deployed && vaultConfig.vaultAddress) {
      const res = await fetch('/api/judge-relay', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'deposit',
          chainId: BSC_TESTNET_CHAIN_ID,
          preCommitment: provisional.preCommitment.toString(),
          amountWei: amountWei.toString(),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        txHash?: `0x${string}`;
        error?: string;
        message?: string;
      };
      if (res.ok && json.ok && json.txHash) {
        const receipt = await publicClient.waitForTransactionReceipt({ hash: json.txHash });
        if (receipt.status !== 'success') {
          throw new Error(`Judge-relayed depositToPrivateYield reverted (${json.txHash}).`);
        }
        let mintedShares = amountWei;
        let leafIndex = merkleTree.leaves.length;
        let issuanceId: bigint | undefined;
        for (const log of receipt.logs) {
          if (log.address.toLowerCase() !== vaultConfig.vaultAddress.toLowerCase()) continue;
          try {
            const decoded = decodeEventLog({
              abi: NOIR_YIELD_VAULT_ABI,
              eventName: 'PrivateYieldDeposit',
              data: log.data,
              topics: log.topics,
            });
            mintedShares = decoded.args.shares;
            leafIndex = Number(decoded.args.leafIndex);
            issuanceId = decoded.args.issuanceId;
            break;
          } catch {
            // ignore
          }
        }
        const finalNote = createShieldedNote({
          spendSecret: provisional.spendSecret,
          noteSalt: provisional.noteSalt,
          issuanceId,
          shares: mintedShares,
          domain,
          leafIndex,
          depositAssetsWei: amountWei,
          depositTxHash: json.txHash,
          source: 'judge_relay',
          label: `Judge Relay Deposit #${leafIndex}`,
        });
        addNote(finalNote, false);
        const synced = await resyncMerkleRoot({
          minLeafCount: finalNote.leafIndex + 1,
          hintBlock: Number(receipt.blockNumber),
          knownLeaf: { leafIndex: finalNote.leafIndex, leaf: finalNote.leaf },
        });
        pushActivity({
          kind: 'deposit',
          title: `Judge-relayed ${formatWeiToBnb(amountWei, 4)} tBNB deposit`,
          detail: `Only public preCommitment sent (0B secret). Leaf #${leafIndex} confirmed on Chain 97.`,
          txHash: json.txHash,
          badge: 'LIVE BSC TESTNET',
        });
        return { note: finalNote, treeAfter: synced.tree, txHash: json.txHash, mode: 'live_relay' };
      }
      throw new Error(json.message ?? `Judge relay returned HTTP ${res.status}.`);
    }

    // 3. Pre-deploy local Depth-12 Poseidon WASM flow (full real cryptography!)
    const nextTree = merkleTree.clone();
    const leafIndex = nextTree.insert(provisional.leaf);
    const localNote: ShieldedNote = {
      ...provisional,
      leafIndex,
      label: `Shielded Note #${leafIndex}`,
    };
    addNote(localNote, true);
    pushActivity({
      kind: 'deposit',
      title: `Minted Shielded Note #${leafIndex} (${formatWeiToBnb(amountWei, 4)} tBNB)`,
      detail: `Inserted into Depth-12 Poseidon tree in browser RAM. Root ${shortHex(nextTree.getRoot())}.`,
      badge: 'LOCAL WASM · PRE-DEPLOY',
    });
    return { note: localNote, treeAfter: nextTree, mode: 'local_wasm' };
  };

  const handleManualDeposit = async (preferWallet: boolean) => {
    setDepositing(true);
    setFlowBanner(null);
    try {
      const amountWei = parseEther(depositBnb.trim() || '0.001');
      if (amountWei < JUDGE_RELAY_LIMITS.minDepositWei) {
        throw new Error('Minimum vault deposit is 0.0005 tBNB.');
      }
      const res = await executeDeposit(amountWei, preferWallet);
      setFlowBanner({
        type: 'ok',
        text:
          res.mode === 'local_wasm'
            ? `Shielded note #${res.note.leafIndex} minted in browser RAM. Real Groth16 proving is immediately ready below.`
            : `Deposit confirmed on BSC Testnet (leaf #${res.note.leafIndex}).`,
      });
    } catch (err) {
      setFlowBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Deposit failed.',
      });
    } finally {
      setDepositing(false);
    }
  };

  const decodeChangeLeafIndexFromReceipt = (
    logs: readonly { address: string; data: `0x${string}`; topics: readonly `0x${string}`[] }[],
    vaultAddress: `0x${string}`,
  ): { hasChangeNote: boolean; changeLeafIndex: number | null } => {
    for (const log of logs) {
      if (log.address.toLowerCase() !== vaultAddress.toLowerCase()) continue;
      try {
        const decoded = decodeEventLog({
          abi: NOIR_YIELD_VAULT_ABI,
          eventName: 'PrivateYieldExit',
          data: log.data,
          topics: log.topics as [`0x${string}`, ...`0x${string}`[]],
        });
        return {
          hasChangeNote: Boolean(decoded.args.hasChangeNote),
          changeLeafIndex: Number(decoded.args.changeLeafIndex),
        };
      } catch {
        // Non-matching log
      }
    }
    return { hasChangeNote: false, changeLeafIndex: null };
  };

  const handleManualHarvestOrExit = async () => {
    if (!selectedNote || !harvestPreview) return;
    setProvingHarvest(true);
    setHarvestStatus(null);
    try {
      const cleanRecipient = recipientAddress.trim();
      if (!/^0x[0-9a-fA-F]{40}$/.test(cleanRecipient) || cleanRecipient.toLowerCase() === zeroAddress) {
        throw new Error('Recipient must be a valid non-zero 0x EVM address.');
      }

      const memoHash: `0x${string}` =
        exitMode === 1
          ? await resolveOrFetchOneClickMemoHash(cleanRecipient)
          : (('0x' + '00'.repeat(32)) as `0x${string}`);

      const ext: WithdrawExtData = {
        recipient: cleanRecipient as `0x${string}`,
        relayer: zeroAddress,
        relayerFeeBps: 0n,
        exitMode,
        zecMemoHash: memoHash,
      };

      const proofTree = telemetry.vault.deployed
        ? (await resyncMerkleRoot()).tree
        : merkleTree.clone();

      if (selectedNote.leafIndex >= proofTree.leaves.length) {
        throw new Error(
          'Local Merkle tree is behind this note index — click "Resync Merkle Root" first.',
        );
      }
      const merkleProof = proofTree.getProof(selectedNote.leafIndex);

      const zkResult = await generateSpendProofInBrowser({
        note: selectedNote,
        merkleProof,
        withdrawnShares: harvestPreview.withdrawnShares,
        ext,
        nextChangeLeafIndex: proofTree.leaves.length,
      });

      if (!zkResult.localVerified) {
        throw new Error('Local Groth16 verification against NoirYieldSpend_vkey.json failed.');
      }

      setLastSpendProof(zkResult);

      let txHash: `0x${string}` | undefined;
      let confirmedChangeNote = zkResult.changeNote;

      if (telemetry.vault.deployed && vaultConfig.vaultAddress) {
        const res = await fetch('/api/judge-relay', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'relayWithdraw',
            chainId: BSC_TESTNET_CHAIN_ID,
            a: zkResult.calldata.a.map((v) => v.toString()),
            b: zkResult.calldata.b.map((row) => row.map((v) => v.toString())),
            c: zkResult.calldata.c.map((v) => v.toString()),
            root: zkResult.root.toString(),
            nullifierHash: zkResult.nullifierHash.toString(),
            withdrawnShares: zkResult.withdrawnShares.toString(),
            newCommitment: zkResult.newCommitment.toString(),
            ext: {
              recipient: ext.recipient,
              relayer: ext.relayer,
              relayerFeeBps: ext.relayerFeeBps.toString(),
              exitMode: ext.exitMode,
              zecMemoHash: ext.zecMemoHash,
            },
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          txHash?: `0x${string}`;
          message?: string;
        };
        if (!res.ok || !json.ok || !json.txHash) {
          throw new Error(json.message ?? `Relayer rejected withdrawal (HTTP ${res.status}).`);
        }
        txHash = json.txHash;

        const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
        if (receipt.status !== 'success') {
          throw new Error(`privateWithdrawOrHarvest reverted on BSC Testnet (${txHash}).`);
        }

        const exitDecoded = decodeChangeLeafIndexFromReceipt(
          receipt.logs,
          vaultConfig.vaultAddress,
        );
        if (
          confirmedChangeNote &&
          exitDecoded.hasChangeNote &&
          exitDecoded.changeLeafIndex !== null
        ) {
          confirmedChangeNote = {
            ...confirmedChangeNote,
            leafIndex: exitDecoded.changeLeafIndex,
            depositTxHash: txHash,
          };
        }
        await resyncMerkleRoot();
      }

      markNoteSpent(selectedNote.id, txHash, confirmedChangeNote);

      const actionLabel = confirmedChangeNote
        ? `Partial harvest (${harvestPct}%) + atomic change-note #${confirmedChangeNote.leafIndex}`
        : `Full private exit to ${shortHex(cleanRecipient)}`;

      pushActivity({
        kind: confirmedChangeNote ? 'harvest' : 'exit',
        title: actionLabel,
        detail: `NoirYieldSpend Groth16 proved in ${zkResult.provingMs}ms & verified in ${zkResult.verifyMs}ms (extDataHash ${shortHex(zkResult.extDataHash)}).`,
        txHash,
        badge: txHash ? 'LIVE BSC TESTNET' : 'LOCAL WASM VERIFIED',
      });

      setHarvestStatus({
        type: 'ok',
        text: confirmedChangeNote
          ? `Groth16 proof verified (${zkResult.provingMs}ms prove / ${zkResult.verifyMs}ms verify). Atomic change-note #${confirmedChangeNote.leafIndex} inserted into Browser RAM — export your plaintext JSON backup below!`
          : `Groth16 full exit proof verified (${zkResult.provingMs}ms prove / ${zkResult.verifyMs}ms verify) to fresh address ${shortHex(cleanRecipient)}.`,
        txHash,
        provingMs: zkResult.provingMs,
        verifyMs: zkResult.verifyMs,
      });
    } catch (err) {
      setHarvestStatus({
        type: 'error',
        text: err instanceof Error ? err.message : 'Groth16 spend proof failed.',
      });
    } finally {
      setProvingHarvest(false);
    }
  };

  // 1-Click Judge Live Flow: Deposit -> Venus Yield Epoch -> 30% Partial Harvest -> Full Exit
  const runOneClickJudgeFlow = async () => {
    setFlowRunning(true);
    setFlowBanner(null);
    setFlowSteps(INITIAL_FLOW_STEPS);

    try {
      // Step 1: Deposit 0.001 tBNB
      updateStep('deposit', { state: 'running', detail: 'Sampling BN254 spendSecret & noteSalt in browser RAM…' });
      const depStart = performance.now();
      const depositRes = await executeDeposit(JUDGE_RELAY_LIMITS.depositWei, false);
      const depMs = Math.round(performance.now() - depStart);
      updateStep('deposit', {
        state: 'done',
        timingMs: depMs,
        txHash: depositRes.txHash,
        detail: `Leaf #${depositRes.note.leafIndex} committed (${shortHex(depositRes.note.leaf)}). 0B secret transmitted.`,
      });

      // Step 2: Venus vBNB Yield Epoch
      updateStep('yield', { state: 'running', detail: 'Accruing Venus Protocol vBNB yield index…' });
      const yieldStart = performance.now();
      let yieldTxHash: string | undefined;
      if (telemetry.vault.deployed && vaultConfig.vaultAddress) {
        const yRes = await fetch('/api/judge-relay', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'yieldEpoch',
            chainId: BSC_TESTNET_CHAIN_ID,
            amountWei: JUDGE_RELAY_LIMITS.yieldEpochWei.toString(),
          }),
        });
        const yJson = (await yRes.json()) as { ok?: boolean; txHash?: string; message?: string };
        if (!yRes.ok || !yJson.ok) {
          throw new Error(yJson.message ?? 'Yield epoch relay failed.');
        }
        yieldTxHash = yJson.txHash;
        await refreshTelemetry();
      } else {
        setSimulatedYieldBps((prev) => prev + 2000);
      }
      const yieldMs = Math.round(performance.now() - yieldStart);
      const liveApy =
        telemetry.venus.supplyApyPct !== null
          ? `${telemetry.venus.supplyApyPct.toFixed(2)}% live Venus vBNB APY`
          : 'Venus vBNB rate synced';
      updateStep('yield', {
        state: 'done',
        timingMs: yieldMs,
        txHash: yieldTxHash,
        detail: yieldTxHash
          ? `Donated 0.0002 tBNB yield epoch on Chain 97 (${liveApy}).`
          : `Index boosted (+20.0% demo epoch anchored to ${liveApy}).`,
      });
      pushActivity({
        kind: 'yield',
        title: 'Venus vBNB yield epoch accrued',
        detail: yieldTxHash ? 'Live donateYield() confirmed on BSC Testnet.' : `Anchored to ${liveApy}.`,
        txHash: yieldTxHash,
        badge: yieldTxHash ? 'LIVE BSC TESTNET' : 'LIVE VENUS TELEMETRY',
      });

      // Resolve live 1Click-anchored ZEC return memo hashes for exitMode=1
      const resolveDemoZecMemoHash = async (stageTag: string): Promise<`0x${string}`> => {
        if (boundOneClickQuote?.zecMemoHash && BigInt(boundOneClickQuote.zecMemoHash) !== 0n) {
          return boundOneClickQuote.zecMemoHash;
        }
        let bnbUsd = 'live';
        let zecUsd = 'live';
        try {
          const pr = await fetch('/api/oneclick/prices');
          if (pr.ok) {
            const pj = (await pr.json()) as { BNB?: number | null; ZEC?: number | null };
            if (typeof pj.BNB === 'number' && pj.BNB > 0) bnbUsd = pj.BNB.toFixed(2);
            if (typeof pj.ZEC === 'number' && pj.ZEC > 0) zecUsd = pj.ZEC.toFixed(2);
          }
        } catch {
          // fall back to timestamp-bound memo hash
        }
        return keccak256(
          toBytes(`ny-zec-return:${stageTag}:bnbUsd=${bnbUsd}:zecUsd=${zecUsd}:${Date.now()}`),
        );
      };

      // Step 3: 30% Partial Yield Harvest bound to exitMode=1 ZEC return route (REAL Groth16 WASM!)
      updateStep('harvest', {
        state: 'running',
        detail: 'Running in-browser BN254 Groth16 prover (30% harvest · exitMode=1 ZEC route + 70% change-note)…',
      });
      const harvestRecipient = privateKeyToAccount(generatePrivateKey()).address;
      const harvestMemoHash = await resolveDemoZecMemoHash('stage3-partial-harvest');
      const harvestShares = (depositRes.note.shares * 30n) / 100n;
      const harvestExt: WithdrawExtData = {
        recipient: harvestRecipient,
        relayer: zeroAddress,
        relayerFeeBps: 0n,
        exitMode: 1,
        zecMemoHash: harvestMemoHash,
      };

      const treeForHarvest = depositRes.treeAfter.clone();
      const harvestMerkleProof = treeForHarvest.getProof(depositRes.note.leafIndex);
      const harvestZk = await generateSpendProofInBrowser({
        note: depositRes.note,
        merkleProof: harvestMerkleProof,
        withdrawnShares: harvestShares,
        ext: harvestExt,
        nextChangeLeafIndex: treeForHarvest.leaves.length,
      });

      if (!harvestZk.localVerified || !harvestZk.changeNote) {
        throw new Error('Partial harvest Groth16 proof verification failed.');
      }

      let harvestTxHash: `0x${string}` | undefined;
      let confirmedChangeNote = harvestZk.changeNote;
      let treeAfterHarvest: PoseidonMerkleTree;

      if (telemetry.vault.deployed && vaultConfig.vaultAddress) {
        const hRes = await fetch('/api/judge-relay', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'relayWithdraw',
            chainId: BSC_TESTNET_CHAIN_ID,
            a: harvestZk.calldata.a.map((v) => v.toString()),
            b: harvestZk.calldata.b.map((r) => r.map((v) => v.toString())),
            c: harvestZk.calldata.c.map((v) => v.toString()),
            root: harvestZk.root.toString(),
            nullifierHash: harvestZk.nullifierHash.toString(),
            withdrawnShares: harvestZk.withdrawnShares.toString(),
            newCommitment: harvestZk.newCommitment.toString(),
            ext: {
              recipient: harvestExt.recipient,
              relayer: harvestExt.relayer,
              relayerFeeBps: '0',
              exitMode: 1,
              zecMemoHash: harvestExt.zecMemoHash,
            },
          }),
        });
        const hJson = (await hRes.json()) as {
          ok?: boolean;
          txHash?: `0x${string}`;
          message?: string;
        };
        if (!hRes.ok || !hJson.ok || !hJson.txHash) {
          throw new Error(hJson.message ?? 'Partial harvest relay failed.');
        }
        harvestTxHash = hJson.txHash;
        const harvestReceipt = await publicClient.waitForTransactionReceipt({
          hash: harvestTxHash,
        });
        if (harvestReceipt.status !== 'success') {
          throw new Error(`Partial harvest transaction reverted (${harvestTxHash}).`);
        }
        const exitDecoded = decodeChangeLeafIndexFromReceipt(
          harvestReceipt.logs,
          vaultConfig.vaultAddress,
        );
        if (exitDecoded.hasChangeNote && exitDecoded.changeLeafIndex !== null) {
          confirmedChangeNote = {
            ...confirmedChangeNote,
            leafIndex: exitDecoded.changeLeafIndex,
            depositTxHash: harvestTxHash,
          };
        }
        const postHarvestSync = await resyncMerkleRoot({
          minLeafCount: confirmedChangeNote.leafIndex + 1,
          hintBlock: Number(harvestReceipt.blockNumber),
          knownLeaf: {
            leafIndex: confirmedChangeNote.leafIndex,
            leaf: confirmedChangeNote.leaf,
          },
        });
        treeAfterHarvest = postHarvestSync.tree;
      } else {
        treeAfterHarvest = treeForHarvest.clone();
        treeAfterHarvest.insert(confirmedChangeNote.leaf);
      }

      markNoteSpent(depositRes.note.id, harvestTxHash, confirmedChangeNote);
      setLastSpendProof(harvestZk);

      updateStep('harvest', {
        state: 'done',
        timingMs: harvestZk.provingMs,
        txHash: harvestTxHash,
        detail: `Proved in ${harvestZk.provingMs}ms · exitMode=1 (ZEC route ${shortHex(harvestMemoHash, 6, 4)}) · 70% principal kept in change-note #${confirmedChangeNote.leafIndex} (0 personal wallet, 0 user gas).`,
      });
      pushActivity({
        kind: 'harvest',
        title: `30% Partial Harvest → ZEC Route + Change-Note #${confirmedChangeNote.leafIndex}`,
        detail: `Groth16 exitMode=1 (${harvestZk.provingMs}ms) · zecMemoHash ${shortHex(harvestMemoHash, 6, 4)} · 0 personal wallet.`,
        txHash: harvestTxHash,
        badge: harvestTxHash ? 'LIVE BSC TESTNET' : 'LOCAL WASM VERIFIED',
      });

      // Step 4: Full Private Exit spending the atomic change-note (exitMode=1 ZEC route)
      updateStep('exit', {
        state: 'running',
        detail: 'Proving full exit of atomic change-note bound to exitMode=1 ZEC return route…',
      });
      const exitRecipient = privateKeyToAccount(generatePrivateKey()).address;
      const exitMemoHash = await resolveDemoZecMemoHash('stage4-full-exit');
      const exitExt: WithdrawExtData = {
        recipient: exitRecipient,
        relayer: zeroAddress,
        relayerFeeBps: 0n,
        exitMode: 1,
        zecMemoHash: exitMemoHash,
      };

      const exitMerkleProof = treeAfterHarvest.getProof(confirmedChangeNote.leafIndex);
      const exitZk = await generateSpendProofInBrowser({
        note: confirmedChangeNote,
        merkleProof: exitMerkleProof,
        withdrawnShares: confirmedChangeNote.shares,
        ext: exitExt,
      });

      if (!exitZk.localVerified) {
        throw new Error('Full exit Groth16 proof verification failed.');
      }

      let exitTxHash: `0x${string}` | undefined;
      if (telemetry.vault.deployed && vaultConfig.vaultAddress) {
        const eRes = await fetch('/api/judge-relay', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'relayWithdraw',
            chainId: BSC_TESTNET_CHAIN_ID,
            a: exitZk.calldata.a.map((v) => v.toString()),
            b: exitZk.calldata.b.map((r) => r.map((v) => v.toString())),
            c: exitZk.calldata.c.map((v) => v.toString()),
            root: exitZk.root.toString(),
            nullifierHash: exitZk.nullifierHash.toString(),
            withdrawnShares: exitZk.withdrawnShares.toString(),
            newCommitment: '0',
            ext: {
              recipient: exitExt.recipient,
              relayer: exitExt.relayer,
              relayerFeeBps: '0',
              exitMode: exitExt.exitMode,
              zecMemoHash: exitExt.zecMemoHash,
            },
          }),
        });
        const eJson = (await eRes.json()) as {
          ok?: boolean;
          txHash?: `0x${string}`;
          message?: string;
        };
        if (!eRes.ok || !eJson.ok || !eJson.txHash) {
          throw new Error(eJson.message ?? 'Full exit relay failed.');
        }
        exitTxHash = eJson.txHash;
        const exitReceipt = await publicClient.waitForTransactionReceipt({ hash: exitTxHash });
        if (exitReceipt.status !== 'success') {
          throw new Error(`Full private exit reverted on BSC Testnet (${exitTxHash}).`);
        }
        await resyncMerkleRoot();
      }

      markNoteSpent(confirmedChangeNote.id, exitTxHash, null);
      setLastSpendProof(exitZk);

      updateStep('exit', {
        state: 'done',
        timingMs: exitZk.provingMs,
        txHash: exitTxHash,
        detail: `Proved in ${exitZk.provingMs}ms · exitMode=1 (ZEC route ${shortHex(exitMemoHash, 6, 4)}) · settled via disposable 1-time addr (Testnet tBNB cannot burn to Mainnet 1Click solver; Mainnet V4 routes directly to 1Click → u1…).`,
      });
      pushActivity({
        kind: 'exit',
        title: `Full Private Exit → ZEC Route (exitMode=1)`,
        detail: `Change-note spent with newCommitment=0 (${exitZk.provingMs}ms Groth16 prove) · zecMemoHash ${shortHex(exitMemoHash, 6, 4)}.`,
        txHash: exitTxHash,
        badge: exitTxHash ? 'LIVE BSC TESTNET' : 'LOCAL WASM VERIFIED',
      });

      setFlowBanner({
        type: 'ok',
        text: telemetry.vault.deployed
          ? 'End-to-end 4-stage shielded lifecycle completed on BSC Testnet with 2 verified BN254 Groth16 proofs (both bound to exitMode=1 ZEC return routes, 0 personal wallet, 0 user gas).'
          : 'End-to-end 4-stage lifecycle verified with 2 real in-browser BN254 Groth16 proofs against /zk/NoirYieldSpend_vkey.json (pre-deploy WASM mode). Ready for ZK Viewing-Key Audit!',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '1-Click Judge Flow failed.';
      setFlowSteps((prev) =>
        prev.map((s) => (s.state === 'running' ? { ...s, state: 'error', detail: msg } : s)),
      );
      setFlowBanner({ type: 'error', text: msg });
    } finally {
      setFlowRunning(false);
    }
  };

  const handleExportBackup = () => {
    if (notes.length === 0) {
      setBackupFeedback({ type: 'error', text: 'Mint at least one shielded note before exporting a backup.' });
      return;
    }
    const json = serializeNoteBackup(notes);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `noiryield-notes-backup-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupFeedback({
      type: 'ok',
      text: `Exported ${notes.length} shielded note${notes.length === 1 ? '' : 's'} to plaintext local JSON backup containing private spendSecret — store offline securely.`,
    });
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = await file.text();
      const restored = parseNoteBackup(raw);
      replaceNotes(restored);
      setBackupFeedback({
        type: 'ok',
        text: `Restored ${restored.length} note${restored.length === 1 ? '' : 's'} after verifying BN254 field bounds and Poseidon key integrity.`,
      });
    } catch (err) {
      setBackupFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to parse note backup file.',
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleResyncRoot = async () => {
    setSyncingRoot(true);
    setBackupFeedback(null);
    try {
      const result = await resyncMerkleRoot();
      setBackupFeedback({
        type: result.ok ? 'ok' : 'error',
        text: result.message,
      });
    } catch (err) {
      setBackupFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Merkle root resync failed.',
      });
    } finally {
      setSyncingRoot(false);
    }
  };

  return (
    <div className="ny-fade-enter space-y-5">
      {/* COMPACT TOOLBAR: POOL SELECTOR + TASK SUB-NAV */}
      {workspaceMode !== 'mainnet' && (
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div
          className="studio-subnav w-fit flex-wrap"
          role="tablist"
          aria-label="Select shielded yield vault pool"
        >
          {!workspaceMode && (
            <button
              type="button"
              role="tab"
              aria-selected={selectedPool === 'MAINNET_USDC'}
              data-active={selectedPool === 'MAINNET_USDC' ? 'true' : 'false'}
              onClick={() => setSelectedPool('MAINNET_USDC')}
              className="studio-subnav-btn"
            >
              Mainnet Stablecoins · 4 Vaults (56)
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={selectedPool === 'BNB'}
            data-active={selectedPool === 'BNB' ? 'true' : 'false'}
            onClick={() => setSelectedPool('BNB')}
            className="studio-subnav-btn"
          >
            Testnet BNB · 60s Demo (97)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={selectedPool === 'DUSDC'}
            data-active={selectedPool === 'DUSDC' ? 'true' : 'false'}
            onClick={() => setSelectedPool('DUSDC')}
            className="studio-subnav-btn"
          >
            Testnet dUSDC · 1-Click (97)
          </button>
        </div>

        {selectedPool === 'BNB' && (
          <div
            className="studio-subnav"
            role="tablist"
            aria-label="BNB vault actions"
          >
            <button
              type="button"
              role="tab"
              aria-selected={vaultView === 'demo'}
              data-active={vaultView === 'demo' ? 'true' : 'false'}
              onClick={() => setVaultView('demo')}
              className="studio-subnav-btn"
            >
              60s Live Demo
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={vaultView === 'manual'}
              data-active={vaultView === 'manual' ? 'true' : 'false'}
              onClick={() => setVaultView('manual')}
              className="studio-subnav-btn"
            >
              Deposit &amp; Harvest
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={vaultView === 'wallets'}
              data-active={vaultView === 'wallets' ? 'true' : 'false'}
              onClick={() => setVaultView('wallets')}
              className="studio-subnav-btn"
            >
              Wallets &amp; Notes ({notes.length})
            </button>
          </div>
        )}
      </div>
      )}

      {selectedPool === 'MAINNET_USDC' ? (
        <MainnetDualVaultPanel
          initialVaultId={mainnetVaultId}
          onJumpToBridge={() => onJumpToTab('bridge')}
        />
      ) : selectedPool === 'DUSDC' ? (
        <UsdcVaultPanel onJumpToBridge={() => onJumpToTab('bridge')} />
      ) : (
        <>
      {/* 1-CLICK JUDGE LIVE FLOW — PRIMARY EMPHASIS PANEL */}
      {vaultView === 'demo' && (
      <section className="ny-panel flow-hero p-5 sm:p-6" id="oneclick-flow">
        <div className="relative flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                Start here: the full journey in one click
              </h2>
              <span
                className={`ny-badge ${
                  telemetry.vault.deployed ? 'ny-badge-verified' : 'ny-badge-amber'
                }`}
              >
                {telemetry.vault.deployed ? 'LIVE BSC TESTNET' : 'REAL BROWSER GROTH16 · PRE-DEPLOY'}
              </span>
            </div>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Zero personal wallet, zero user gas. Deposit a standard 0.001 tBNB ticket via the
              shared Sponsor Relayer, accrue Venus vBNB yield, partial-harvest 30% with{' '}
              <code>exitMode = 1</code> (<code>zecMemoHash</code> bound inside Groth16), and
              privately exit the remaining change-note.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void runOneClickJudgeFlow()}
            disabled={flowRunning}
            className="ny-btn ny-btn-primary shrink-0 px-5 py-3 text-sm"
          >
            {flowRunning ? (
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
            ) : (
              <Play className="h-4 w-4 fill-current" strokeWidth={1.75} />
            )}
            <span>{flowRunning ? 'Running Groth16 Lifecycle…' : 'Try the live 60s flow'}</span>
          </button>
        </div>

        <div className="relative mt-5">
          <div
            className="stage-progress"
            role="progressbar"
            aria-label="Journey progress"
            aria-valuemin={0}
            aria-valuemax={4}
            aria-valuenow={flowSteps.filter((x) => x.state === 'done').length}
          >
            <span
              style={{
                transform: `scaleX(${flowSteps.filter((x) => x.state === 'done').length / 4})`,
              }}
            />
          </div>
          <p className="mt-2 text-xs text-[var(--text-muted)]" aria-live="polite">
            {flowRunning ? (
              <>
                Working on stage{' '}
                {Math.min(4, flowSteps.filter((x) => x.state === 'done').length + 1)} of 4.{' '}
                <ThinkingOrbs label="Proof in progress" /> Proofs take a few seconds in your
                browser. Keep this tab open.
              </>
            ) : flowSteps.every((x) => x.state === 'done') ? (
              'All 4 stages complete. Your harvest and exit are on Chain 97.'
            ) : (
              'Four stages, about a minute. Each stage shows its transaction when it lands.'
            )}
          </p>
          {telemetry.error && !flowRunning && (
            <p className="ny-banner ny-banner-warn mt-3" role="status">
              Chain 97 RPC is not answering right now, so a stage may wait or fail. The flow
              retries with backoff instead of hammering the network. You can still press the
              button; nothing real is at risk on testnet.
            </p>
          )}
        </div>
        <ol className="relative mt-5 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {flowSteps.map((step, idx) => (
            <li
              key={step.id}
              data-state={step.state}
              style={{ animationDelay: `${idx * 60}ms` }}
              className="ny-well stage-card flex flex-col justify-between p-3.5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="ny-num font-mono text-xs text-[var(--text-muted)]">
                    Stage {idx + 1}/4
                  </span>
                  {step.state === 'done' && (
                    <span className="ny-badge ny-badge-verified ny-num">
                      <CheckCircle2 className="h-3 w-3" strokeWidth={2} />
                      {step.timingMs !== undefined ? `${step.timingMs}ms` : 'DONE'}
                    </span>
                  )}
                  {step.state === 'running' && (
                    <span className="ny-badge ny-badge-amber">
                      <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2} />
                      PROVING
                    </span>
                  )}
                  {step.state === 'error' && (
                    <span className="ny-badge ny-badge-danger">ERROR</span>
                  )}
                  {step.state === 'idle' && (
                    <span className="ny-badge ny-badge-neutral">READY</span>
                  )}
                </div>
                <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">{step.label}</p>
                <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-[1.35] text-[var(--accent-primary)]">
                  <EyeOff className="mt-0.5 h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>{step.bscScanSees}</span>
                </p>
                {step.detail && (
                  <p className="mt-1.5 text-xs leading-[1.45] text-[var(--text-secondary)]">
                    {step.detail}
                  </p>
                )}
              </div>

              {step.txHash && (
                <a
                  href={`${vaultConfig.explorerUrl}/tx/${step.txHash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2.5 inline-flex items-center gap-1 font-mono text-xs text-[var(--accent-zcash)] hover:underline"
                >
                  <span>{shortHex(step.txHash, 8, 6)}</span>
                  <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                </a>
              )}
            </li>
          ))}
        </ol>

        <details className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2 text-xs">
          <summary className="cursor-pointer font-medium text-[var(--text-secondary)]">
            What you see if you click BscScan (Honest EVM Privacy X-Ray)
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] leading-[1.45] text-[var(--text-secondary)]">
            <li>
              <strong>Why an amount &amp; 0x… appear on BscScan:</strong> Every public EVM chain
              (BSC Mainnet &amp; Testnet) records transfer values and contract callers — no smart
              contract can encrypt native/ERC-20 transfer amounts on BscScan.
            </li>
            <li>
              <strong>Why your identity is NOT exposed:</strong> <code>From</code> is the shared
              Sponsor Relayer (Mainnet V4: ownerless <code>CREATE2</code> box + Keeper), never your
              personal EOA; <code>exitMode = 1</code> binds the Groth16 proof to your ZEC return
              route (<code>zecMemoHash</code>); and the remaining 70% stays hidden inside an opaque
              change-note hash.
            </li>
            <li>
              <strong>Testnet 60s demo vs Mainnet V4:</strong> This Chain 97 demo runs all 4 stages
              back-to-back on <code>tBNB</code> (settling <code>tBNB</code> to a disposable 1-time
              address instead of burning testnet coins into a Mainnet 1Click solver). On Mainnet
              V4, <code>exitMode = 1</code> routes USDC/USDT directly to 1Click back to fresh
              shielded <code>u1…</code> using Fixed Tickets + delayed harvests to limit timing
              correlation.
            </li>
          </ul>
        </details>

        {flowBanner && (
          <div
            className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              flowBanner.type === 'ok'
                ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
            }`}
          >
            <span className="flex items-center gap-3">
              {flowBanner.type === 'ok' && <SuccessCheck size={36} />}
              <span>{flowBanner.text}</span>
            </span>
            {flowBanner.type === 'ok' && (
              <button
                type="button"
                onClick={() => onJumpToTab('audit')}
                className="ny-btn ny-btn-secondary px-3 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent-zcash)]" strokeWidth={1.75} />
                <span>Audit with Viewing Key</span>
              </button>
            )}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-4 text-xs">
          <span className="text-[var(--text-muted)]">Need manual steps or your own wallet?</span>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setVaultView('manual')}
              className="ny-btn ny-btn-secondary px-3 py-1.5 text-xs"
            >
              Open Manual Deposit &amp; Exit
            </button>
            <button
              type="button"
              onClick={() => setVaultView('wallets')}
              className="ny-btn ny-btn-ghost px-3 py-1.5 text-xs"
            >
              Wallets &amp; Notes ({notes.length})
            </button>
          </div>
        </div>
      </section>
      )}

      {/* DUAL-SDK WALLET CONNECTION STRIP */}
      {vaultView === 'wallets' && (
      <div className="space-y-5">
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Zcash Dual-SDK Panel */}
        <div className="ny-panel p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                Zcash Shielded Wallet Layer
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Powered by <code className="font-mono text-[var(--text-primary)]">@rhea-finance/zcash-wallet-adapter</code> — Noir Wallet, WalletConnect QR, or Sandbox secp256k1 signer.
              </p>
            </div>
            <span
              className={`ny-badge ${
                zcashAdapterKind === 'noir'
                  ? 'ny-badge-verified'
                  : zcashAdapterKind === 'sandbox'
                    ? 'ny-badge-amber'
                    : 'ny-badge-neutral'
              }`}
            >
              {zcashAdapterKind === 'noir'
                ? 'NOIR EXTENSION'
                : zcashAdapterKind === 'walletconnect'
                  ? 'WALLETCONNECT'
                  : zcashAdapterKind === 'sandbox'
                    ? 'SANDBOX SIGNER'
                    : 'IDLE'}
            </span>
          </div>

          <div className="ny-well mt-3.5 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Shielded Unified</span>
              <span className="font-mono text-[var(--text-primary)] break-all">
                {zcashSnapshot?.shieldedAddress
                  ? shortHex(zcashSnapshot.shieldedAddress, 14, 10)
                  : '—'}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Derived Attestation (t1)</span>
              <span className="font-mono text-[var(--text-secondary)]">
                {zcashSnapshot?.transparentAddress ?? '—'}
              </span>
            </div>
          </div>

          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void connectZcash('noir-zcash-wallet')}
              disabled={zcashConnecting}
              className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
            >
              <Wallet className="h-3.5 w-3.5 text-[var(--accent-zcash)]" strokeWidth={1.75} />
              <span>{zcashNoirDetected ? 'Connect Noir Wallet' : 'Noir Wallet (Install)'}</span>
            </button>

            {walletConnectConfigured && (
              <button
                type="button"
                onClick={() => void connectZcash('noir-zcash-walletconnect')}
                disabled={zcashConnecting}
                className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
              >
                <QrCode className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>WalletConnect QR</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void connectZcash('sandbox-zcash-signer')}
              disabled={zcashConnecting}
              className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
            >
              <KeyRound className="h-3.5 w-3.5 text-[var(--accent-zcash)]" strokeWidth={1.75} />
              <span>Sandbox Zcash Signer</span>
            </button>

            {zcashSnapshot?.isConnected && (
              <button
                type="button"
                onClick={() => void disconnectZcash()}
                className="ny-btn ny-btn-ghost px-2.5 py-2 text-xs"
              >
                Disconnect
              </button>
            )}
          </div>

          {walletConnectUri && (
            <div className="ny-well mt-3 p-2.5 text-xs text-[var(--text-secondary)]">
              <span className="font-medium text-[var(--accent-zcash)]">WalletConnect Pairing URI:</span>
              <p className="mt-1 break-all font-mono text-[11px]">{walletConnectUri}</p>
            </div>
          )}

          {zcashError && (
            <p className="mt-2.5 text-xs text-[var(--status-danger-text)]">{zcashError}</p>
          )}
        </div>

        {/* BSC EVM Wallet Panel */}
        <div className="ny-panel p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                BNB Smart Chain EVM Layer
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                <code className="font-mono text-[var(--text-primary)]">@noir-wallet/sdk</code> EIP-6963 (<code className="font-mono">com.zknoir</code>) + MetaMask fallback. Optional when entering via Zero-EOA CREATE2 Zap.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="ny-badge ny-badge-verified text-[10px]">
                Zero-EVM Zap Mode Supported
              </span>
              <span
                className={`ny-badge ${
                  evmAddress && evmChainId === BSC_TESTNET_CHAIN_ID
                    ? 'ny-badge-verified'
                    : evmAddress
                      ? 'ny-badge-bnb'
                      : 'ny-badge-neutral'
                }`}
              >
                {evmAddress
                  ? evmChainId === BSC_TESTNET_CHAIN_ID
                    ? 'CHAIN 97 READY'
                    : `CHAIN ${evmChainId ?? '?'}`
                  : 'RELAYER READY'}
              </span>
            </div>
          </div>

          <div className="ny-well mt-3.5 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Connected EVM Signer</span>
              <span className="font-mono text-[var(--text-primary)]">
                {evmAddress ? `${evmProviderName ?? 'EVM'} · ${shortHex(evmAddress, 8, 6)}` : 'Sponsored testnet gas — no wallet needed'}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Venus vBNB Backing</span>
              <a
                href={`${vaultConfig.explorerUrl}/address/${telemetry.venus.address}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[var(--accent-bnb)] hover:underline"
              >
                <span>{shortHex(telemetry.venus.address, 8, 6)}</span>
                <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
              </a>
            </div>
          </div>

          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void connectBsc('noir')}
              disabled={evmConnecting}
              className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
            >
              <Shield className="h-3.5 w-3.5 text-[var(--accent-bnb)]" strokeWidth={1.75} />
              <span>{hasNoirEvm ? 'Connect Noir EVM' : 'Noir EVM (EIP-6963)'}</span>
            </button>

            <button
              type="button"
              onClick={() => void connectBsc('injected')}
              disabled={evmConnecting}
              className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
            >
              <Wallet className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>{hasInjectedEvm ? 'Connect MetaMask / EVM' : 'Browser EVM'}</span>
            </button>

            {evmAddress && evmChainId !== BSC_TESTNET_CHAIN_ID && (
              <button
                type="button"
                onClick={() => void switchToBscTestnet()}
                className="ny-btn ny-btn-secondary border-[var(--accent-bnb-border)] px-3 py-2 text-xs text-[var(--accent-bnb)]"
              >
                Switch to Chain 97
              </button>
            )}

            {evmAddress && (
              <button
                type="button"
                onClick={disconnectBsc}
                className="ny-btn ny-btn-ghost px-2.5 py-2 text-xs"
              >
                Disconnect
              </button>
            )}
          </div>

          {evmError && (
            <p className="mt-2.5 text-xs text-[var(--status-danger-text)]">{evmError}</p>
          )}
        </div>
      </section>

      {/* BROWSER-RAM SHIELDED NOTE VAULT & BACKUP/RESTORE */}
      </div>
      )}

      {/* INTERACTIVE DEPOSIT & PARTIAL HARVEST / PRIVATE EXIT */}
      {vaultView === 'manual' && (
      <div className="space-y-4">
        {/* Compact Zero-EOA Privacy Route & Inline Note Backup Banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] px-3.5 py-2 text-[11px]">
          <span className="font-mono text-[var(--text-primary)]">
            NoirWallet (<code>u1…</code>) → 1Click → Ownerless CREATE2 Zap → Pooled Venus Vault ·{' '}
            <strong className="text-[var(--status-verified-text)]">0 Personal EVM Address Touched</strong>
          </span>
          {notes.length > 0 && (
            <button
              type="button"
              onClick={handleExportBackup}
              className="ny-btn ny-btn-secondary min-h-7 px-2.5 py-1 text-[11px]"
            >
              <Download className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
              <span>Export JSON Backup ({notes.length})</span>
            </button>
          )}
        </div>
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Deposit Column */}
        <div className="ny-panel flex flex-col justify-between p-5 lg:col-span-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Private Vault Deposit
              </h2>
              <span className="ny-badge ny-badge-bnb ny-num">
                Min 0.0005 tBNB
              </span>
            </div>
            <PlainIntro
              what="Put testnet money into the vault by hand. It becomes a hidden note in your browser, like a sealed envelope only you can open, while the pooled money earns Venus interest."
              youDo="Choose an amount and press deposit. Gas is sponsored on testnet."
              everyoneSees="A deposit arrived and the vault total grew."
              onlyYouKnow="That the note is yours, and its secret keys."
            />
            <p className="mt-3 text-xs text-[var(--text-secondary)]">
              Technical detail: mints a browser-RAM UTXO commitment{' '}
              <code className="font-mono text-[var(--text-primary)]">Poseidon(preCommitment, shares, DOMAIN)</code>{' '}
              backed by Venus <code className="font-mono">vBNB</code>.
            </p>

            <label className="mt-4 block text-xs font-medium text-[var(--text-secondary)]">
              Deposit Amount (tBNB)
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  value={depositBnb}
                  onChange={(e) => setDepositBnb(e.target.value)}
                  className="ny-input ny-num w-full px-3.5 py-2.5 font-mono"
                  placeholder="0.001"
                />
                <button
                  type="button"
                  onClick={() => setDepositBnb('0.001')}
                  className="ny-btn ny-btn-secondary shrink-0 px-3 py-2.5 text-xs"
                >
                  0.001
                </button>
              </div>
            </label>

            <div className="ny-well mt-4 space-y-2 p-3.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-[var(--text-muted)]">Live Venus vBNB APY</span>
                <span className="ny-num font-mono font-semibold text-[var(--status-verified-text)]">
                  {telemetry.venus.supplyApyPct !== null
                    ? `${telemetry.venus.supplyApyPct.toFixed(2)}%${telemetry.error ? ' (last known)' : ''}`
                    : telemetry.error
                      ? 'RPC retrying'
                      : 'loading'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--text-muted)]">Vault Share Price Index</span>
                <span className="ny-num font-mono text-[var(--text-primary)]">
                  {telemetry.vault.sharePriceRay !== null
                    ? `${(Number(telemetry.vault.sharePriceRay) / 1e27).toFixed(6)}×`
                    : `${(1 + simulatedYieldBps / 10_000).toFixed(4)}×`}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--text-muted)]">Merkle Tree Capacity</span>
                <span className="ny-num font-mono text-[var(--text-secondary)]">
                  {telemetry.vault.nextLeafIndex ?? merkleTree.leaves.length} / 4,096 (Depth 12)
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleManualDeposit(false)}
              disabled={depositing}
              className="ny-btn ny-btn-secondary flex-1 px-4 py-2.5 text-xs"
            >
              {depositing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              ) : (
                <ArrowDownToLine className="h-3.5 w-3.5 text-[var(--accent-zcash)]" strokeWidth={1.75} />
              )}
              <span>
                {telemetry.vault.deployed ? 'Deposit (sponsored testnet gas)' : 'Mint Shielded Note (RAM)'}
              </span>
            </button>

            {telemetry.vault.deployed && evmAddress && (
              <button
                type="button"
                onClick={() => void handleManualDeposit(true)}
                disabled={depositing}
                className="ny-btn ny-btn-secondary px-4 py-2.5 text-xs"
              >
                <Wallet className="h-3.5 w-3.5 text-[var(--accent-bnb)]" strokeWidth={1.75} />
                <span>Deposit via Wallet</span>
              </button>
            )}
          </div>
        </div>

        {/* Partial Yield Harvest & Private Exit Column */}
        <div className="ny-panel p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Partial Yield Harvest &amp; Private Exit
            </h2>
            <span className="ny-badge ny-badge-amber ny-num">
              {harvestPct === 100 ? 'FULL EXIT · 0 CHANGE' : `${harvestPct}% HARVEST · ${100 - harvestPct}% CHANGE-NOTE`}
            </span>
          </div>

          <PlainIntro
            what="Take out part of your position, for example just the interest, and keep the rest invested as a fresh hidden note. Your browser proves the note is yours without revealing which one it is."
            youDo="Pick a percentage and a destination, then generate the proof."
            everyoneSees="A payout to the destination and a new hidden note."
            onlyYouKnow="That the payout and the remaining note belong to you."
          />
          <div className="mt-4 space-y-4">
            {/* Active Note selector */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[var(--text-secondary)]">Selected Active Shielded Note</span>
              {selectedNote ? (
                <span className="ny-num font-mono text-[var(--text-primary)]">
                  Leaf #{selectedNote.leafIndex} · {formatWeiToBnb(selectedNote.shares, 6)} shares
                </span>
              ) : (
                <span className="text-[var(--text-muted)]">
                  No active note — mint a note or run the 1-Click Judge Flow.
                </span>
              )}
            </div>

            {/* Interactive Harvest Slider */}
            <div className="ny-well p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--text-primary)]">
                  Withdraw / Harvest Percentage
                </span>
                <span className="ny-num font-mono text-sm font-semibold text-[var(--accent-zcash)]">
                  {harvestPct}%
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={harvestPct}
                onChange={(e) => setHarvestPct(Number(e.target.value))}
                className="ny-range mt-3 w-full"
                aria-label="Partial yield harvest percentage"
              />
              <div className="mt-1.5 flex justify-between font-mono text-[11px] text-[var(--text-muted)] ny-num">
                <span>10% (Harvest)</span>
                <span>30%</span>
                <span>50%</span>
                <span>75%</span>
                <span>100% (Full Exit)</span>
              </div>

              {harvestPreview && (
                <div className="mt-3.5 grid grid-cols-1 gap-2 border-t border-[var(--border-subtle)] pt-3 text-xs sm:grid-cols-3">
                  <div>
                    <span className="block text-[var(--text-muted)]">Withdrawn Shares</span>
                    <span className="ny-num font-mono text-[var(--text-primary)]">
                      {formatWeiToBnb(harvestPreview.withdrawnShares, 6)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[var(--text-muted)]">Atomic Change-Note</span>
                    <span className="ny-num font-mono text-[var(--accent-zcash)]">
                      {harvestPreview.isPartial
                        ? `${formatWeiToBnb(harvestPreview.changeShares, 6)} shares`
                        : '0 (Full Burn)'}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[var(--text-muted)]">Estimated Payout</span>
                    <span className="ny-num font-mono text-[var(--status-verified-text)]">
                      {formatWeiToBnb(harvestPreview.estimatedAssetsWei, 6)} tBNB
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Exit Route Selector & Fresh 0-History Recipient */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setExitMode(0)}
                className={`ny-btn flex-col items-start px-3.5 py-2.5 text-left text-xs ${
                  exitMode === 0
                    ? 'border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] text-[var(--text-primary)]'
                    : 'ny-btn-secondary text-[var(--text-secondary)]'
                }`}
              >
                <span className="font-semibold">Mode 0 · Fresh 0-History BSC Wallet</span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Unlinkable recipient via Groth16 extDataHash
                </span>
              </button>

              <button
                type="button"
                onClick={() => setExitMode(1)}
                className={`ny-btn flex-col items-start px-3.5 py-2.5 text-left text-xs ${
                  exitMode === 1
                    ? 'border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] text-[var(--text-primary)]'
                    : 'ny-btn-secondary text-[var(--text-secondary)]'
                }`}
              >
                <span className="font-semibold">Mode 1 · 1Click ZEC Shielded Exit</span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {boundOneClickQuote
                    ? `Bound: ${shortHex(boundOneClickQuote.zecMemoHash)}`
                    : 'Binds quote commitment into zecMemoHash'}
                </span>
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="ny-recipient-input" className="font-medium text-[var(--text-secondary)]">
                  Unlinkable Recipient Address (bound inside <code className="font-mono">extDataHash</code>)
                </label>
                <button
                  type="button"
                  onClick={generateFreshRecipient}
                  className="text-xs font-medium text-[var(--accent-zcash)] hover:underline"
                >
                  Generate Fresh 0-History Address
                </button>
              </div>
              <input
                id="ny-recipient-input"
                type="text"
                value={recipientAddress}
                onChange={(e) => {
                  setRecipientAddress(e.target.value);
                  if (
                    ephemeralRecipient &&
                    e.target.value.trim().toLowerCase() !==
                      ephemeralRecipient.address.toLowerCase()
                  ) {
                    setEphemeralRecipient(null);
                  }
                }}
                className="ny-input w-full px-3.5 py-2.5 font-mono"
                placeholder="0x…"
              />
              {ephemeralRecipient &&
                recipientAddress.trim().toLowerCase() ===
                  ephemeralRecipient.address.toLowerCase() && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] px-3 py-2 text-[11px] text-[var(--accent-zcash)]">
                    <span className="font-medium">
                      Ephemeral Demo Wallet — Save Key Before Real Funds
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyEphemeralKey()}
                      className="inline-flex items-center gap-1 font-mono font-semibold underline"
                    >
                      <Copy className="h-3 w-3" strokeWidth={1.75} />
                      <span>
                        {copiedEphemeralKey
                          ? 'Private Key Copied'
                          : `Copy Key (${shortHex(ephemeralRecipient.privateKey, 6, 4)})`}
                      </span>
                    </button>
                  </div>
                )}
            </div>

            {exitMode === 1 && !boundOneClickQuote && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-inset)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
                <span>
                  No quote pinned yet — proving Mode 1 will auto-fetch a live BNB → ZEC quote via{' '}
                  <code className="font-mono">/api/oneclick/quote</code>, or bind one manually.
                </span>
                <button
                  type="button"
                  onClick={() => onJumpToTab('bridge')}
                  className="font-medium text-[var(--accent-zcash)] hover:underline"
                >
                  Open Bridge Desk →
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleManualHarvestOrExit()}
              disabled={!selectedNote || provingHarvest}
              className="ny-btn ny-btn-secondary w-full border-[var(--accent-zcash-border)] py-3 text-sm text-[var(--text-primary)]"
            >
              {provingHarvest ? (
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-zcash)]" strokeWidth={2} />
              ) : (
                <ArrowUpRight className="h-4 w-4 text-[var(--accent-zcash)]" strokeWidth={1.75} />
              )}
              <span>
                {provingHarvest
                  ? 'Proving in your browser, a few seconds…'
                  : harvestPct < 100
                    ? `Prove and harvest ${harvestPct}% (keep the rest invested)`
                    : 'Prove and exit fully to the destination'}
              </span>
            </button>
            {!selectedNote && !provingHarvest && (
              <p className="text-xs text-[var(--text-muted)]" role="status">
                This button unlocks once you have an active note. Run the 1-click flow above or
                deposit by hand first. Nothing is wrong; there is just nothing to harvest yet.
              </p>
            )}

            {harvestStatus && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                  harvestStatus.type === 'ok'
                    ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                    : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
                }`}
              >
                <p>{harvestStatus.text}</p>
                {harvestStatus.txHash && (
                  <a
                    href={`${vaultConfig.explorerUrl}/tx/${harvestStatus.txHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-flex items-center gap-1 font-mono underline"
                  >
                    <span>View on BscScan: {shortHex(harvestStatus.txHash, 10, 8)}</span>
                    <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
      </div>
      )}

      {/* BROWSER-RAM SHIELDED NOTE VAULT & BACKUP/RESTORE */}
      {vaultView === 'wallets' && (
      <section className="ny-panel p-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Browser-RAM Shielded Note Vault &amp; Merkle Sync
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Your hidden notes live only in this browser tab memory. Export a JSON backup after
              every deposit or harvest, or closing the tab loses access to them.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setRevealViewingKeys((prev) => !prev)}
              className="ny-btn ny-btn-ghost px-3 py-2 text-xs"
            >
              {revealViewingKeys ? (
                <EyeOff className="h-3.5 w-3.5" strokeWidth={1.75} />
              ) : (
                <Eye className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              <span>{revealViewingKeys ? 'Mask Keys' : 'Reveal Viewing Keys'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleResyncRoot()}
              disabled={syncingRoot}
              className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${syncingRoot ? 'animate-spin' : ''}`}
                strokeWidth={1.75}
              />
              <span>Resync Merkle Root</span>
            </button>

            <button
              type="button"
              onClick={handleExportBackup}
              className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
            >
              <Download className="h-3.5 w-3.5 text-[var(--accent-zcash)]" strokeWidth={1.75} />
              <span>Export JSON Backup</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
            >
              <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Import Backup</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={(e) => void handleImportBackup(e)}
              className="hidden"
            />
          </div>
        </div>

        {backupFeedback && (
          <div
            className={`mt-3 rounded-xl border px-3.5 py-2.5 text-xs ${
              backupFeedback.type === 'ok'
                ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
            }`}
          >
            {backupFeedback.text}
          </div>
        )}

        {notes.length === 0 ? (
          <div className="ny-well mt-4 flex flex-col items-center justify-center px-4 py-8 text-center">
            <Layers className="h-6 w-6 text-[var(--text-muted)]" strokeWidth={1.5} />
            <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">
              No shielded notes in browser RAM yet
            </p>
            <p className="mt-1 max-w-md text-xs text-[var(--text-secondary)]">
              Nothing here yet, and that is expected on a first visit. Run the 1-click flow, deposit
              by hand, or import a JSON note backup.
            </p>
            <a href="#oneclick-flow" className="ny-btn ny-btn-primary mt-4 px-4 py-2.5 text-sm">
              Go to the 1-click flow
            </a>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-medium">Note / Leaf</th>
                  <th className="py-2 pr-3 font-medium">Shares</th>
                  <th className="py-2 pr-3 font-medium">Viewing Key</th>
                  <th className="py-2 pr-3 font-medium">Nullifier Hash</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {notes.map((note) => {
                  const isSelected = selectedNote?.id === note.id;
                  return (
                    <tr
                      key={note.id}
                      className={isSelected ? 'bg-[#F4B728]/[0.04]' : undefined}
                    >
                      <td className="py-3 pr-3">
                        <div className="font-medium text-[var(--text-primary)]">{note.label}</div>
                        <div className="ny-num font-mono text-[11px] text-[var(--text-muted)]">
                          leaf #{note.leafIndex} · {shortHex(note.leaf, 8, 6)}
                        </div>
                      </td>
                      <td className="ny-num py-3 pr-3 font-mono text-[var(--text-primary)]">
                        {formatWeiToBnb(note.shares, 6)}
                      </td>
                      <td className="py-3 pr-3 font-mono text-[var(--text-secondary)]">
                        {revealViewingKeys ? shortHex(note.viewingKey, 12, 8) : 'vk:••••••••••••'}
                      </td>
                      <td className="py-3 pr-3 font-mono text-[var(--text-muted)]">
                        {shortHex(note.nullifierHash, 8, 6)}
                      </td>
                      <td className="py-3 pr-3">
                        <span
                          className={`ny-badge ${
                            note.status === 'active' ? 'ny-badge-verified' : 'ny-badge-neutral'
                          }`}
                        >
                          {note.status === 'active' ? 'ACTIVE' : 'SPENT'}
                        </span>
                      </td>
                      <td className="py-3 text-right">
                        {note.status === 'active' ? (
                          <button
                            type="button"
                            onClick={() => setSelectedNoteId(note.id)}
                            className={`ny-btn px-2.5 py-1.5 text-xs ${
                              isSelected ? 'ny-btn-primary' : 'ny-btn-secondary'
                            }`}
                          >
                            {isSelected ? 'Selected' : 'Select'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedNoteId(note.id);
                              onJumpToTab('audit');
                            }}
                            className="ny-btn ny-btn-ghost px-2.5 py-1.5 text-xs text-[var(--accent-zcash)]"
                          >
                            Audit →
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}
        </>
      )}
    </div>
  );
}
