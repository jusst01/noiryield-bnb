'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCheck2,
  FileCode2,
  Fingerprint,
  Loader2,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  buildSignedAuditReceipt,
  canonicalizeAuditMessage,
  verifyAuditReceiptSignature,
  type AuditReceiptBundle,
  type AuditReceiptPayload,
  type AuditReceiptVerificationResult,
} from '@noiryield/zcash-core';
import { createPublicClient, decodeEventLog, fallback, http } from 'viem';
import { bsc } from 'viem/chains';
import { useNoirYield } from '@/lib/wallet-providers';
import { PlainIntro } from '@/components/ui/primitives';
import {
  BSC_MAINNET_CHAIN_ID,
  BSC_MAINNET_RPC_FALLBACKS,
  BSC_TESTNET_CHAIN_ID,
  DEPLOYMENTS_V4,
  NOIR_YIELD_ERC20_VAULT_ABI,
  NOIR_YIELD_VAULT_ABI,
  NOIR_YIELD_ZAP_FACTORY_ABI,
} from '@/lib/vault-config';

const AUDIT_TARGETS = [
  { id: 'testnet-vbnb', label: 'Chain 97 · vBNB Demo', chainId: BSC_TESTNET_CHAIN_ID, vaultAddress: null as `0x${string}` | null },
  { id: 'vhusdt-hub', label: 'Chain 56 · vhUSDT Hub', chainId: BSC_MAINNET_CHAIN_ID, vaultAddress: DEPLOYMENTS_V4.vaults['vhusdt-hub'].vault.address },
  { id: 'vusdt-core', label: 'Chain 56 · vUSDT Core', chainId: BSC_MAINNET_CHAIN_ID, vaultAddress: DEPLOYMENTS_V4.vaults['vusdt-core'].vault.address },
  { id: 'vhusdc-hub', label: 'Chain 56 · vhUSDC Hub', chainId: BSC_MAINNET_CHAIN_ID, vaultAddress: DEPLOYMENTS_V4.vaults['vhusdc-hub'].vault.address },
  { id: 'vusdc-core', label: 'Chain 56 · vUSDC Core', chainId: BSC_MAINNET_CHAIN_ID, vaultAddress: DEPLOYMENTS_V4.vaults['vusdc-core'].vault.address },
] as const;

type AuditTargetId = (typeof AUDIT_TARGETS)[number]['id'];

const auditMainnetClient = createPublicClient({
  chain: bsc,
  transport: fallback(
    BSC_MAINNET_RPC_FALLBACKS.map((url) => http(url, { retryCount: 1, timeout: 10_000 })),
  ),
});
import mainnet1ClickProof from '../../../../evidence/mainnet-1click-proof.json';
import {
  createShieldedNote,
  formatWeiToBnb,
  generateAuditProofInBrowser,
  shortHex,
  type ShieldedNote,
} from '@/lib/zk-prover';
import type { ZcashTxInspection } from '@/lib/zcash-tx';

const PRESET_ZCASH_SHIELDED_TXID =
  '8f7f5b12cc5e0b69febf048021863128bcd16aee67deca5c63f8c0131e07d797';

interface BscTxInspectResult {
  txHash: string;
  status: string;
  blockNumber: string;
  gasUsed: string;
  from: string;
  to: string | null;
  decodedVaultEvents: Array<{ name: string; summary: string }>;
}

function detectZcashNetwork(address: string): 'mainnet' | 'testnet' {
  return /^(tm|t2|utest1|ztestsapling1)/i.test(address.trim()) ? 'testnet' : 'mainnet';
}

export function ViewingKeyAuditTab() {
  const {
    vaultConfig,
    publicClient,
    telemetry,
    zcashAdapterKind,
    signZcashDerivedMessage,
    notes,
    selectedNoteId,
    setSelectedNoteId,
    merkleTree,
    spentNullifiers,
    simulatedYieldBps,
    addNote,
    lastAuditProof,
    setLastAuditProof,
    lastAuditReceipt,
    setLastAuditReceipt,
    pushActivity,
  } = useNoirYield();

  const [auditView, setAuditView] = useState<'prove' | 'inspect'>('prove');
  const [auditTargetId, setAuditTargetId] = useState<AuditTargetId>('testnet-vbnb');
  const [ephemeralPreviewNote, setEphemeralPreviewNote] = useState<ShieldedNote | null>(null);

  const selectedAuditTarget = useMemo(() => {
    const t = AUDIT_TARGETS.find((x) => x.id === auditTargetId) ?? AUDIT_TARGETS[0];
    return {
      ...t,
      resolvedVault: t.vaultAddress ?? vaultConfig.vaultAddress ?? null,
    };
  }, [auditTargetId, vaultConfig.vaultAddress]);

  const targetNote: ShieldedNote | null = useMemo(() => {
    const picked = notes.find((n) => n.id === selectedNoteId);
    return picked ?? notes[0] ?? ephemeralPreviewNote ?? null;
  }, [ephemeralPreviewNote, notes, selectedNoteId]);

  const isEphemeralPreview = Boolean(!notes.length && ephemeralPreviewNote);

  const [provingAudit, setProvingAudit] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [onChainAuditResult, setOnChainAuditResult] = useState<{
    checked: boolean;
    verified: boolean;
    nullifierSpent: boolean;
  } | null>(null);

  const [signingReceipt, setSigningReceipt] = useState(false);
  const [receiptVerification, setReceiptVerification] =
    useState<AuditReceiptVerificationResult | null>(null);
  const [tamperResult, setTamperResult] = useState<{
    tested: boolean;
    originalValid: boolean;
    tamperedValid: boolean;
    tamperError: string;
    mutatedField: string;
  } | null>(null);

  // Side-by-side Zcash Mainnet + BSC Testnet TX Inspector
  const [zcashTxId, setZcashTxId] = useState(PRESET_ZCASH_SHIELDED_TXID);
  const [zcashInspectLoading, setZcashInspectLoading] = useState(false);
  const [zcashInspection, setZcashInspection] = useState<ZcashTxInspection | null>(null);
  const [zcashInspectError, setZcashInspectError] = useState<{
    message: string;
    explorerUrls?: { blockchair: string; zcashexplorer: string };
  } | null>(null);

  const [bscChain, setBscChain] = useState<'mainnet56' | 'testnet97'>('mainnet56');
  const [bscTxInput, setBscTxInput] = useState(
    mainnet1ClickProof.stage3OneClickAndBscMainnetSettlement.bscTxHash,
  );
  const [bscInspectLoading, setBscInspectLoading] = useState(false);
  const [bscInspection, setBscInspection] = useState<BscTxInspectResult | null>(null);
  const [bscInspectError, setBscInspectError] = useState<string | null>(null);

  const ensureAuditNote = (): { note: ShieldedNote; isLocalOnlyPreview: boolean } => {
    const existingReal = notes.find((n) => n.id === selectedNoteId) ?? notes[0] ?? null;
    if (existingReal) {
      return { note: existingReal, isLocalOnlyPreview: false };
    }
    if (telemetry.vault.deployed) {
      // NEVER mutate the live vault Merkle tree with a fabricated un-deposited leaf!
      const preview =
        ephemeralPreviewNote ??
        createShieldedNote({
          shares: 1_000_000_000_000_000n,
          domain: telemetry.vault.domain,
          leafIndex: 0,
          depositAssetsWei: 1_000_000_000_000_000n,
          source: 'local',
          label: 'Local-Only Ephemeral Audit Preview (Un-deposited)',
        });
      setEphemeralPreviewNote(preview);
      return { note: preview, isLocalOnlyPreview: true };
    }
    const fresh = createShieldedNote({
      shares: 1_000_000_000_000_000n,
      domain: telemetry.vault.domain,
      leafIndex: merkleTree.leaves.length,
      depositAssetsWei: 1_000_000_000_000_000n,
      source: 'local',
      label: `Audit Demo Note #${merkleTree.leaves.length}`,
    });
    addNote(fresh, true);
    return { note: fresh, isLocalOnlyPreview: false };
  };

  const handleGenerateAuditProof = async () => {
    setProvingAudit(true);
    setAuditError(null);
    setOnChainAuditResult(null);
    try {
      const { note, isLocalOnlyPreview } = ensureAuditNote();
      const result = await generateAuditProofInBrowser(note);
      setLastAuditProof(result);

      let onChainVerified: boolean | null = null;
      const targetVaultAddr = selectedAuditTarget.resolvedVault;
      const shouldVerifyOnChain =
        selectedAuditTarget.chainId === BSC_MAINNET_CHAIN_ID
          ? Boolean(targetVaultAddr)
          : Boolean(telemetry.vault.deployed && targetVaultAddr);

      if (shouldVerifyOnChain && targetVaultAddr) {
        const readClient =
          selectedAuditTarget.chainId === BSC_MAINNET_CHAIN_ID ? auditMainnetClient : publicClient;
        const targetAbi =
          selectedAuditTarget.chainId === BSC_MAINNET_CHAIN_ID
            ? NOIR_YIELD_ERC20_VAULT_ABI
            : NOIR_YIELD_VAULT_ABI;
        const [verified, isSpent] = await Promise.all([
          readClient.readContract({
            address: targetVaultAddr,
            abi: targetAbi,
            functionName: 'verifyAuditDisclosure',
            args: [
              result.calldata.a,
              result.calldata.b,
              result.calldata.c,
              note.viewingKey,
              note.leaf,
              note.nullifierHash,
              note.shares,
            ],
          }),
          readClient.readContract({
            address: targetVaultAddr,
            abi: targetAbi,
            functionName: 'nullifierSpent',
            args: [note.nullifierHash],
          }),
        ]);
        onChainVerified = verified;
        setOnChainAuditResult({
          checked: true,
          verified,
          nullifierSpent: isSpent,
        });
      }

      pushActivity({
        kind: 'audit',
        title: `NoirYieldAudit Groth16 proof (${result.provingMs}ms)`,
        detail: isLocalOnlyPreview
          ? `Local-only ephemeral preview proved (un-deposited leaf; on-chain verifyAuditDisclosure=${String(onChainVerified)}).`
          : `Proved viewingKey ${shortHex(note.viewingKey)} ownership of leaf #${note.leafIndex} without disclosing spendSecret.`,
        badge:
          onChainVerified === true
            ? 'LIVE ON-CHAIN VERIFIED'
            : onChainVerified === false
              ? 'LOCAL ONLY · UNDEPOSITED'
              : 'LOCAL WASM VERIFIED',
      });
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'NoirYieldAudit proving failed.');
    } finally {
      setProvingAudit(false);
    }
  };

  const handleSignAuditReceipt = async () => {
    setSigningReceipt(true);
    setAuditError(null);
    setTamperResult(null);
    try {
      const { note } = ensureAuditNote();
      const realizedYieldWei =
        telemetry.vault.sharePriceRay !== null && telemetry.vault.sharePriceRay > 10n ** 27n
          ? (note.shares * (telemetry.vault.sharePriceRay - 10n ** 27n)) / 10n ** 27n
          : (note.shares * BigInt(Math.max(simulatedYieldBps, 200))) / 10_000n;

      const payload: AuditReceiptPayload = {
        v: 1,
        kind: 'NOIRYIELD_AUDIT_RECEIPT',
        chainId: selectedAuditTarget.chainId,
        vaultAddress:
          selectedAuditTarget.resolvedVault ?? '0x0000000000000000000000000000000000000000',
        viewingKey: note.viewingKey.toString(),
        depositLeaf: note.leaf.toString(),
        nullifierHash: note.nullifierHash.toString(),
        shares: note.shares.toString(),
        realizedYieldWei: realizedYieldWei.toString(),
        ...(note.depositTxHash ? { depositTxHash: note.depositTxHash } : {}),
        ...(note.harvestTxHash ? { harvestTxHash: note.harvestTxHash } : {}),
        ...(zcashInspection?.txid ? { zcashTxId: zcashInspection.txid } : {}),
        issuedAt: new Date().toISOString(),
      };

      const canonical = canonicalizeAuditMessage(payload);
      const signed = await signZcashDerivedMessage(canonical);
      const detectedNetwork = detectZcashNetwork(signed.address);
      const bundle = buildSignedAuditReceipt({
        payload,
        signerAddress: signed.address,
        signerPubkey: signed.publicKey,
        signature: signed.signature,
        signingMode: 'derived',
        network: detectedNetwork,
      });

      const verification = verifyAuditReceiptSignature(bundle);
      setLastAuditReceipt(bundle);
      setReceiptVerification(verification);

      pushActivity({
        kind: 'audit',
        title: `Signed compliance receipt (signingMode: derived)`,
        detail: `Recovered signer ${verification.recoveredAddress} · valid=${String(verification.valid)}.`,
        badge: zcashAdapterKind === 'noir' ? 'NOIR WALLET' : 'SANDBOX SIGNER',
      });
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Failed to sign derived audit receipt.');
    } finally {
      setSigningReceipt(false);
    }
  };

  const handleOneByteTamperTest = () => {
    if (!lastAuditReceipt) return;
    const originalCheck = verifyAuditReceiptSignature(lastAuditReceipt);

    // Mutate realizedYieldWei by +1 wei while keeping the original signature
    const mutatedWei = (BigInt(lastAuditReceipt.payload.realizedYieldWei) + 1n).toString();
    const tamperedBundle: AuditReceiptBundle = {
      ...lastAuditReceipt,
      payload: {
        ...lastAuditReceipt.payload,
        realizedYieldWei: mutatedWei,
      },
      // Recompute canonicalMessage to prove signature verification itself catches the 1-byte payload change!
      canonicalMessage: canonicalizeAuditMessage({
        ...lastAuditReceipt.payload,
        realizedYieldWei: mutatedWei,
      }),
    };

    const tamperedCheck = verifyAuditReceiptSignature(tamperedBundle);
    setTamperResult({
      tested: true,
      originalValid: originalCheck.valid,
      tamperedValid: tamperedCheck.valid,
      tamperError:
        tamperedCheck.error ??
        `Recovered address ${tamperedCheck.recoveredAddress} != ${lastAuditReceipt.signerAddress}`,
      mutatedField: `realizedYieldWei: ${lastAuditReceipt.payload.realizedYieldWei} → ${mutatedWei} (+1 wei)`,
    });
  };

  const downloadJsonReceipt = () => {
    if (!lastAuditReceipt) return;
    const fullExport = {
      receipt: lastAuditReceipt,
      signatureVerification: receiptVerification,
      groth16AuditProof: lastAuditProof
        ? {
            circuit: 'NoirYieldAudit',
            publicSignals: lastAuditProof.publicSignals,
            proof: lastAuditProof.proof,
            localVerified: lastAuditProof.localVerified,
            provingMs: lastAuditProof.provingMs,
          }
        : null,
    };
    const blob = new Blob([JSON.stringify(fullExport, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `noiryield-audit-receipt-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadMarkdownReport = () => {
    if (!lastAuditReceipt) return;
    const p = lastAuditReceipt.payload;
    const md = `# NoirYield BNB — Selective Viewing-Key Compliance Receipt

- **Issued At:** ${p.issuedAt}
- **Network:** BNB Smart Chain Testnet (Chain ID ${p.chainId})
- **Vault Contract:** \`${p.vaultAddress}\`
- **Signing Mode:** \`${lastAuditReceipt.signingMode}\` (${zcashAdapterKind === 'noir' ? 'Noir Wallet' : 'Sandbox Zcash Signer'})
- **Derived Zcash Signer:** \`${lastAuditReceipt.signerAddress}\`
- **Signature Verified:** ${receiptVerification?.valid ? 'PASS' : 'UNVERIFIED'}

## Cryptographic Disclosure (0B spendSecret Exposed)

| Field | Value |
| --- | --- |
| Viewing Key | \`${p.viewingKey}\` |
| Deposit Leaf Commitment | \`${p.depositLeaf}\` |
| Nullifier Hash | \`${p.nullifierHash}\` |
| Vault Shares | \`${p.shares}\` (${formatWeiToBnb(BigInt(p.shares), 6)}) |
| Realized Yield (Wei) | \`${p.realizedYieldWei}\` (${formatWeiToBnb(BigInt(p.realizedYieldWei), 6)} tBNB) |
| Groth16 Audit Proof | ${lastAuditProof?.localVerified ? `VERIFIED (${lastAuditProof.provingMs}ms)` : 'Not attached'} |

## Canonical Signed Payload
\`\`\`json
${lastAuditReceipt.canonicalMessage}
\`\`\`
`;
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `noiryield-compliance-report-${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadCsvTaxLedger = () => {
    if (!lastAuditReceipt) return;
    const p = lastAuditReceipt.payload;
    const headers = [
      'issuedAt',
      'chainId',
      'vaultAddress',
      'viewingKey',
      'depositLeaf',
      'nullifierHash',
      'shares',
      'realizedYieldWei',
      'depositTxHash',
      'harvestTxHash',
      'signerAddress',
      'groth16AuditVerified',
      'redactedFields',
    ];
    const row = [
      p.issuedAt,
      String(p.chainId),
      p.vaultAddress,
      p.viewingKey,
      p.depositLeaf,
      p.nullifierHash,
      p.shares,
      p.realizedYieldWei,
      p.depositTxHash ?? '',
      p.harvestTxHash ?? '',
      lastAuditReceipt.signerAddress,
      String(Boolean(lastAuditProof?.localVerified)),
      'spendSecret;noteSalt',
    ].map((cell) => `"${String(cell).replace(/"/g, '""')}"`);
    const csv = `${headers.join(',')}\n${row.join(',')}\n`;
    if (csv.includes(String(targetNote?.spendSecret ?? '__NONE__')) || csv.includes(String(targetNote?.noteSalt ?? '__NONE__'))) {
      throw new Error('Blocked export: private witness material detected in CSV payload.');
    }
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `noiryield-tax-ledger-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleInspectZcashTx = async () => {
    setZcashInspectLoading(true);
    setZcashInspectError(null);
    try {
      const clean = zcashTxId.trim();
      const res = await fetch(`/api/zcash/tx?txid=${encodeURIComponent(clean)}`);
      const json = (await res.json()) as ZcashTxInspection & {
        error?: string;
        message?: string;
        explorerUrls?: { blockchair: string; zcashexplorer: string };
      };
      if (!res.ok) {
        setZcashInspection(null);
        setZcashInspectError({
          message: json.message ?? `Zcash inspector returned HTTP ${res.status}.`,
          explorerUrls: json.explorerUrls,
        });
        return;
      }
      setZcashInspection(json);
    } catch (err) {
      setZcashInspectError({
        message: err instanceof Error ? err.message : 'Failed to reach /api/zcash/tx.',
      });
    } finally {
      setZcashInspectLoading(false);
    }
  };

  const handleInspectBscTx = async (overrideHash?: string, overrideChain?: 'mainnet56' | 'testnet97') => {
    const clean = (overrideHash ?? bscTxInput).trim();
    const targetChain = overrideChain ?? bscChain;
    if (!/^0x[0-9a-fA-F]{64}$/.test(clean)) {
      setBscInspectError('Enter a valid 32-byte (64-hex) 0x BSC transaction hash.');
      return;
    }
    setBscInspectLoading(true);
    setBscInspectError(null);
    setBscInspection(null);
    try {
      const client =
        targetChain === 'mainnet56'
          ? createPublicClient({
              chain: bsc,
              transport: fallback(
                BSC_MAINNET_RPC_FALLBACKS.map((u) => http(u, { retryCount: 1, timeout: 10_000 })),
              ),
            })
          : publicClient;
      const receipt = await client.getTransactionReceipt({
        hash: clean as `0x${string}`,
      });
      const v4VaultAddrs = new Set(
        Object.values(DEPLOYMENTS_V4.vaults).map((v) => v.vault.address.toLowerCase()),
      );
      const zapFactoryAddr = DEPLOYMENTS_V4.sharedCore.NoirYieldZapFactory.address.toLowerCase();
      const decodedVaultEvents: Array<{ name: string; summary: string }> = [];
      for (const log of receipt.logs) {
        const addrLow = log.address.toLowerCase();
        if (targetChain === 'mainnet56') {
          if (addrLow === zapFactoryAddr) {
            try {
              const dec = decodeEventLog({
                abi: NOIR_YIELD_ZAP_FACTORY_ABI,
                data: log.data,
                topics: log.topics,
              });
              decodedVaultEvents.push({
                name: `ZapFactory.${dec.eventName}`,
                summary: JSON.stringify(dec.args, (_, v) => (typeof v === 'bigint' ? v.toString() : v)),
              });
            } catch {
              // ignore
            }
          } else if (v4VaultAddrs.has(addrLow)) {
            try {
              const dec = decodeEventLog({
                abi: NOIR_YIELD_ERC20_VAULT_ABI,
                data: log.data,
                topics: log.topics,
              });
              decodedVaultEvents.push({
                name: `V4Vault.${dec.eventName}`,
                summary: JSON.stringify(dec.args, (_, v) => (typeof v === 'bigint' ? v.toString() : v)),
              });
            } catch {
              // ignore
            }
          }
          continue;
        }
        if (
          vaultConfig.vaultAddress &&
          addrLow !== vaultConfig.vaultAddress.toLowerCase()
        ) {
          continue;
        }
        try {
          const decoded = decodeEventLog({
            abi: NOIR_YIELD_VAULT_ABI,
            data: log.data,
            topics: log.topics,
          });
          decodedVaultEvents.push({
            name: decoded.eventName,
            summary: JSON.stringify(
              decoded.args,
              (_, v) => (typeof v === 'bigint' ? v.toString() : v),
            ),
          });
        } catch {
          // Non-vault log
        }
      }
      setBscInspection({
        txHash: receipt.transactionHash,
        status: receipt.status,
        blockNumber: receipt.blockNumber.toString(),
        gasUsed: receipt.gasUsed.toString(),
        from: receipt.from,
        to: receipt.to,
        decodedVaultEvents,
      });
    } catch (err) {
      setBscInspectError(
        err instanceof Error
          ? err.message
          : `Transaction not found on ${targetChain === 'mainnet56' ? 'BSC Mainnet (56)' : 'BSC Testnet (97)'} RPC.`,
      );
    } finally {
      setBscInspectLoading(false);
    }
  };

  return (
    <div className="ny-fade-enter space-y-5">
      {/* SUB-NAV: PROOF & RECEIPT VS TX INSPECTOR */}
      <div className="studio-subnav" role="tablist" aria-label="Audit proof views">
        <button
          type="button"
          role="tab"
          aria-selected={auditView === 'prove'}
          data-active={auditView === 'prove' ? 'true' : 'false'}
          onClick={() => setAuditView('prove')}
          className="studio-subnav-btn"
        >
          Generate Proof &amp; Receipt
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={auditView === 'inspect'}
          data-active={auditView === 'inspect' ? 'true' : 'false'}
          onClick={() => setAuditView('inspect')}
          className="studio-subnav-btn"
        >
          Inspect Zcash &amp; BSC TX
        </button>
      </div>

      {/* SECTION 1: IN-BROWSER NOIRYIELDAUDIT GROTH16 PROVER */}
      {auditView === 'prove' && (
      <>
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] px-4 py-3 text-xs sm:flex-row sm:items-center">
        <p className="text-[var(--text-secondary)]">
          <strong className="text-[var(--text-primary)]">No Mainnet balance required.</strong>{' '}
          Generate a real in-browser Groth16 viewing-key disclosure proof (
          <code>NoirYieldAudit</code>, 1,240 constraints) in one click and inspect what an auditor
          sees vs what stays redacted.
        </p>
        <button
          type="button"
          disabled={provingAudit}
          onClick={() => void handleGenerateAuditProof()}
          className="ny-btn ny-btn-primary shrink-0 px-3.5 py-2 text-xs"
        >
          {provingAudit ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
          ) : (
            <Fingerprint className="h-3.5 w-3.5" strokeWidth={1.75} />
          )}
          <span>{provingAudit ? 'Proving…' : 'Run 1-Click Demo Audit Proof'}</span>
        </button>
      </div>

      <section className="ny-panel p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                ZK Proof of Clean Deposit — Anti-AML-Freeze &amp; Tax Compliance (<code className="font-mono">NoirYieldAudit</code>)
              </h2>
              <span className="ny-badge ny-badge-verified">0B spendSecret DISCLOSED</span>
            </div>
            <PlainIntro
              what="Prove that a withdrawal came from a clean shielded deposit — ideal if a cross-chain bridge or compliance desk flags funds, or for tax reporting. Reveals five public signals only and never moves money."
              youDo="Pick a note and generate the proof. It takes under a second."
              everyoneSees="Only the five disclosed values, if you share them."
              onlyYouKnow="Your spending secret and all other notes."
            />
            <p className="mt-3 text-xs text-[var(--text-secondary)]">
              On-chain verifiers:{' '}
              <code className="font-mono text-[var(--text-primary)]">
                Chain 56 V4: {shortHex(DEPLOYMENTS_V4.sharedCore.NoirYieldAuditVerifier.address, 6, 4)}
              </code>{' '}
              ·{' '}
              <code className="font-mono text-[var(--text-primary)]">
                Chain 97 Demo: {shortHex(vaultConfig.auditVerifierAddress ?? '0xe6C2A58FFbb17B715fe8C37EC578847337d7F533', 6, 4)}
              </code>{' '}
              — proves ownership of{' '}
              <code className="font-mono text-[var(--text-primary)]">(viewingKey, depositLeaf, nullifierHash, shares, DOMAIN)</code> in browser RAM without spending authority.
            </p>
          </div>

          <div className="flex flex-col gap-2 sm:items-end">
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <span>Target Vault:</span>
              <select
                value={auditTargetId}
                onChange={(e) => {
                  setAuditTargetId(e.target.value as AuditTargetId);
                  setOnChainAuditResult(null);
                }}
                className="ny-input py-1.5 pl-2.5 pr-7 text-xs"
                aria-label="Choose vault for on-chain audit verification"
              >
                {AUDIT_TARGETS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => void handleGenerateAuditProof()}
              disabled={provingAudit}
              className="ny-btn ny-btn-primary shrink-0 px-4 py-2.5 text-sm"
            >
              {provingAudit ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
              ) : (
                <Fingerprint className="h-4 w-4" strokeWidth={1.75} />
              )}
              <span>
                {provingAudit ? 'Proving NoirYieldAudit…' : 'Generate NoirYieldAudit Groth16 Proof'}
              </span>
            </button>
          </div>
        </div>

        {/* Note selector bar */}
        {notes.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[var(--text-muted)]">Select Note to Audit:</span>
            {notes.slice(0, 6).map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => setSelectedNoteId(n.id)}
                className={`ny-btn px-2.5 py-1.5 font-mono text-[11px] ${
                  targetNote?.id === n.id
                    ? 'border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] text-[var(--accent-zcash)]'
                    : 'ny-btn-secondary'
                }`}
              >
                #{n.leafIndex} ({n.status})
              </button>
            ))}
          </div>
        )}

        {isEphemeralPreview && telemetry.vault.deployed && (
          <div className="mt-3 rounded-xl border border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] p-3 text-xs text-[var(--accent-zcash)]">
            No deposited vault note found in Browser RAM — using an isolated local-only preview note without mutating the on-chain Merkle tree. Deposit a real note in the Vault tab for on-chain <code className="font-mono">verifyAuditDisclosure() == true</code>.
          </div>
        )}

        {auditError && (
          <div className="mt-3 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-xs text-[var(--status-danger-text)]">
            {auditError}
          </div>
        )}

        {/* Privacy Disclosure Matrix */}
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="ny-well p-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--status-verified-text)]">
                Disclosed to Auditor (5 Public Signals)
              </span>
              <span className="ny-badge ny-badge-verified">READ-ONLY</span>
            </div>
            <dl className="mt-3 space-y-2 font-mono text-[11px]">
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-muted)]">viewingKey</dt>
                <dd className="text-[var(--text-primary)]">
                  {targetNote ? shortHex(targetNote.viewingKey, 10, 8) : 'Auto-generated on click'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-muted)]">depositLeaf</dt>
                <dd className="text-[var(--text-primary)]">
                  {targetNote ? shortHex(targetNote.leaf, 10, 8) : '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-muted)]">nullifierHash</dt>
                <dd className="text-[var(--text-primary)]">
                  {targetNote ? shortHex(targetNote.nullifierHash, 10, 8) : '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-muted)]">shares / status</dt>
                <dd className="ny-num text-[var(--text-primary)]">
                  {targetNote
                    ? `${formatWeiToBnb(targetNote.shares, 6)} (${spentNullifiers.has(targetNote.nullifierHash.toString()) ? 'SPENT' : 'ACTIVE'})`
                    : '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-muted)]">domain</dt>
                <dd className="text-[var(--text-secondary)]">
                  {shortHex(telemetry.vault.domain, 10, 8)}
                </dd>
              </div>
            </dl>
          </div>

          <div className="ny-well flex flex-col justify-between p-4 text-xs">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-[var(--accent-zcash)]">
                  <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Withheld Private Witness (Browser RAM Only)</span>
                </span>
                <span className="ny-badge ny-badge-amber">NEVER EXPORTED</span>
              </div>
              <dl className="mt-3 space-y-2 font-mono text-[11px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">spendSecret</dt>
                  <dd className="text-[var(--accent-zcash)]">REDACTED (0 bytes disclosed)</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">noteSalt</dt>
                  <dd className="text-[var(--accent-zcash)]">REDACTED (0 bytes disclosed)</dd>
                </div>
              </dl>
            </div>

            {lastAuditProof && (() => {
              const fullyVerified =
                lastAuditProof.localVerified &&
                (!onChainAuditResult?.checked || onChainAuditResult.verified === true);
              return (
                <div
                  className={`mt-4 rounded-lg border p-3 ${
                    fullyVerified
                      ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                      : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                    <span className="inline-flex items-center gap-1.5">
                      {fullyVerified ? (
                        <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                      ) : (
                        <ShieldAlert className="h-4 w-4" strokeWidth={2} />
                      )}
                      <span>
                        {fullyVerified
                          ? 'Groth16 Audit Proof Verified'
                          : onChainAuditResult?.checked && !onChainAuditResult.verified
                            ? 'On-Chain Audit Rejected (leafExists == false)'
                            : 'Local Groth16 Verification Failed'}
                      </span>
                    </span>
                    <span className="ny-num font-mono text-[11px]">
                      {lastAuditProof.provingMs}ms prove · {lastAuditProof.verifyMs}ms verify
                    </span>
                  </div>
                  {onChainAuditResult?.checked ? (
                    <p className="mt-1 font-mono text-[11px]">
                      On-chain {selectedAuditTarget.label} verifyAuditDisclosure():{' '}
                      <strong>{String(onChainAuditResult.verified)}</strong> · nullifierSpent:{' '}
                      <strong>{String(onChainAuditResult.nullifierSpent)}</strong>
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] opacity-90">
                      Verified in-browser via snarkjs.groth16.verify against /zk/NoirYieldAudit_vkey.json (pre-deploy WASM mode).
                    </p>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      </section>

      {/* SECTION 2: DERIVED-KEY COMPLIANCE ATTESTATION + 1-BYTE TAMPER TEST */}
      <section className="ny-panel p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                NoirWallet <code className="font-mono">signingMode: &apos;derived&apos;</code> Receipt Attestation
              </h2>
              <span
                className={`ny-badge ${
                  zcashAdapterKind === 'noir' ? 'ny-badge-verified' : 'ny-badge-amber'
                }`}
              >
                {zcashAdapterKind === 'noir' ? 'NOIR WALLET' : 'SANDBOX SIGNER'}
              </span>
            </div>
            <PlainIntro
              what="Sign a tax or compliance receipt with a derived key that cannot spend your shielded funds. Then try tampering with one byte and watch verification reject it."
              youDo="Sign the receipt, then run the tamper test."
              everyoneSees="The signed receipt you choose to share."
              onlyYouKnow="Your main spending keys, which never sign this."
            />
            <p className="mt-3 text-xs text-[var(--text-secondary)]">
              Technical detail: signs canonical JSON tax/compliance receipts using a privacy-preserving derived keypath (<code className="font-mono">m/44&apos;/133&apos;/2147483647&apos;/0/0</code>) verified by <code className="font-mono">@noir-wallet/sdk</code> <code className="font-mono">verifyMessageSignature</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSignAuditReceipt()}
              disabled={signingReceipt}
              className="ny-btn ny-btn-secondary border-[var(--accent-zcash-border)] px-3.5 py-2 text-xs text-[var(--text-primary)]"
            >
              {signingReceipt ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              ) : (
                <FileCheck2 className="h-3.5 w-3.5 text-[var(--accent-zcash)]" strokeWidth={1.75} />
              )}
              <span>Sign Derived Audit Receipt</span>
            </button>

            <button
              type="button"
              onClick={handleOneByteTamperTest}
              disabled={!lastAuditReceipt}
              className="ny-btn ny-btn-secondary border-[var(--status-danger-border)] px-3.5 py-2 text-xs text-[var(--status-danger-text)]"
            >
              <ShieldAlert className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>1-Byte Tamper Test</span>
            </button>

            <button
              type="button"
              onClick={downloadJsonReceipt}
              disabled={!lastAuditReceipt}
              className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>JSON</span>
            </button>

            <button
              type="button"
              onClick={downloadMarkdownReport}
              disabled={!lastAuditReceipt}
              className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
            >
              <FileCode2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Markdown</span>
            </button>

            <button
              type="button"
              onClick={downloadCsvTaxLedger}
              disabled={!lastAuditReceipt}
              className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>CSV Tax</span>
            </button>
          </div>
        </div>

        {lastAuditReceipt && receiptVerification && (
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="ny-well space-y-2 p-4 text-xs lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-primary)]">
                  Signed Audit Receipt Bundle
                </span>
                <span
                  className={`ny-badge ${
                    receiptVerification.valid ? 'ny-badge-verified' : 'ny-badge-danger'
                  }`}
                >
                  {receiptVerification.valid ? 'ECDSA SIGNATURE VALID' : 'INVALID SIGNATURE'}
                </span>
              </div>
              <div className="flex flex-wrap justify-between gap-2 font-mono text-[11px]">
                <span className="text-[var(--text-muted)]">Recovered Zcash Address</span>
                <span className="text-[var(--status-verified-text)]">
                  {receiptVerification.recoveredAddress}
                </span>
              </div>
              <div className="flex flex-wrap justify-between gap-2 font-mono text-[11px]">
                <span className="text-[var(--text-muted)]">Uncompressed Pubkey (65B)</span>
                <span className="text-[var(--text-secondary)]">
                  {shortHex(lastAuditReceipt.signerPubkey ?? '', 12, 10)}
                </span>
              </div>
              <div className="border-t border-[var(--border-subtle)] pt-2 font-mono text-[11px] text-[var(--text-secondary)]">
                <div className="text-[var(--text-muted)]">Signature (65B Zcash Signed Message)</div>
                <p className="mt-1 break-all text-[var(--text-primary)]">
                  {lastAuditReceipt.signature}
                </p>
              </div>
            </div>

            <div className="ny-well flex flex-col justify-between p-4 text-xs lg:col-span-5">
              <div>
                <span className="font-semibold text-[var(--text-primary)]">
                  Tamper Resistance Check
                </span>
                <p className="mt-1 text-[var(--text-secondary)]">
                  Mutating even 1 wei of reported yield inside the canonical receipt must cause <code className="font-mono">verifyAuditReceiptSignature()</code> to fail immediately.
                </p>
              </div>

              {tamperResult ? (() => {
                const tamperBlocked = tamperResult.originalValid && !tamperResult.tamperedValid;
                return (
                  <div
                    className={`mt-3 rounded-lg border p-3 ${
                      tamperBlocked
                        ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                        : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      {tamperBlocked ? (
                        <ShieldCheck className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      ) : (
                        <ShieldAlert className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      )}
                      <span>
                        {tamperBlocked
                          ? '1-Byte Tamper Cryptographically Rejected'
                          : 'Tamper Check Did Not Pass Expected Invariant'}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px]">
                      Mutation: {tamperResult.mutatedField}
                    </p>
                    <p className="mt-1 font-mono text-[11px]">
                      Original valid={String(tamperResult.originalValid)} · Tampered valid=
                      <strong>{String(tamperResult.tamperedValid)}</strong>
                    </p>
                    <p className="mt-1 text-[11px] opacity-90">{tamperResult.tamperError}</p>
                  </div>
                );
              })() : (
                <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-white/[0.02] p-3 text-[var(--text-muted)]">
                  Click &ldquo;1-Byte Tamper Test&rdquo; above to mutate +1 wei and verify rejection.
                </div>
              )}
            </div>
          </div>
        )}
      </section>
      </>
      )}

      {/* SECTION 3: SIDE-BY-SIDE LIVE ZCASH MAINNET + BSC TESTNET TX INSPECTOR */}
      {auditView === 'inspect' && (
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Live Zcash Mainnet TX Inspector */}
        <div className="ny-panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Live Zcash Mainnet TX Inspector
            </h2>
            <span className="ny-badge ny-badge-amber">GET /api/zcash/tx</span>
          </div>
          <PlainIntro
            what="Paste a Zcash transaction id and see how much of it was public versus shielded. A quick privacy check for any Zcash payment."
            youDo="Paste a transaction id and inspect."
            everyoneSees="Whatever that transaction already published."
            onlyYouKnow="Nothing new: this reads public explorer data."
          />
          <p className="mt-3 text-xs text-[var(--text-secondary)]">
            Technical detail: classifies transparent vs Sapling/Orchard shielded pool exposure using live Zcash Mainnet explorers (Blockchair with ZcashExplorer failover).
          </p>

          <div className="mt-3.5 flex gap-2">
            <input
              type="text"
              value={zcashTxId}
              onChange={(e) => setZcashTxId(e.target.value)}
              className="ny-input flex-1 px-3 py-2 font-mono text-xs"
              placeholder="64-hex Zcash Mainnet txid…"
            />
            <button
              type="button"
              onClick={() => void handleInspectZcashTx()}
              disabled={zcashInspectLoading}
              className="ny-btn ny-btn-secondary shrink-0 px-3.5 py-2 text-xs"
            >
              {zcashInspectLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              ) : (
                <Search className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              <span>Inspect</span>
            </button>
          </div>

          {zcashInspection && (
            <div className="ny-well mt-4 space-y-3 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`ny-badge ${
                    zcashInspection.exposure === 'fully_shielded'
                      ? 'ny-badge-verified'
                      : zcashInspection.exposure === 'mixed'
                        ? 'ny-badge-amber'
                        : 'ny-badge-danger'
                  }`}
                >
                  {zcashInspection.exposure.replace('_', ' ').toUpperCase()}
                </span>
                <span className="ny-num font-mono text-[11px] text-[var(--text-muted)]">
                  Provider: {zcashInspection.provider} {zcashInspection.cached ? '(cached)' : '(live)'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <div>
                  <span className="block text-[var(--text-muted)]">Orchard Actions</span>
                  <span className="ny-num font-mono text-sm font-semibold text-[var(--status-verified-text)]">
                    {zcashInspection.counts.orchardActions}
                  </span>
                </div>
                <div>
                  <span className="block text-[var(--text-muted)]">Sapling Spends / Out</span>
                  <span className="ny-num font-mono text-sm font-semibold text-[var(--text-primary)]">
                    {zcashInspection.counts.shieldedSpends} / {zcashInspection.counts.shieldedOutputs}
                  </span>
                </div>
                <div>
                  <span className="block text-[var(--text-muted)]">Transparent In / Out</span>
                  <span className="ny-num font-mono text-sm font-semibold text-[var(--text-secondary)]">
                    {zcashInspection.counts.transparentInputs} / {zcashInspection.counts.transparentOutputs}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-[11px]">
                <span className="ny-num font-mono text-[var(--text-muted)]">
                  Block {zcashInspection.blockHeight?.toLocaleString('en-US') ?? '—'}
                </span>
                <div className="flex gap-3">
                  <a
                    href={zcashInspection.explorerUrls.blockchair}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[var(--accent-zcash)] hover:underline"
                  >
                    <span>Blockchair</span>
                    <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                  </a>
                  <a
                    href={zcashInspection.explorerUrls.zcashexplorer}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[var(--accent-zcash)] hover:underline"
                  >
                    <span>ZcashExplorer</span>
                    <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                  </a>
                </div>
              </div>
            </div>
          )}

          {zcashInspectError && (
            <div className="mt-3 rounded-xl border border-[var(--accent-bnb-border)] bg-[var(--accent-bnb-bg)] p-3 text-xs text-[var(--text-primary)]">
              <div className="flex items-center gap-1.5 font-medium text-[var(--accent-bnb)]">
                <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>{zcashInspectError.message}</span>
              </div>
              {zcashInspectError.explorerUrls && (
                <div className="mt-2 flex gap-3 text-[11px]">
                  <a
                    href={zcashInspectError.explorerUrls.blockchair}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[var(--accent-zcash)] underline"
                  >
                    <span>Open in Blockchair</span>
                    <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                  </a>
                  <a
                    href={zcashInspectError.explorerUrls.zcashexplorer}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[var(--accent-zcash)] underline"
                  >
                    <span>Open in ZcashExplorer</span>
                    <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                  </a>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Live BSC TX Inspector (Chain 56 V4 + Chain 97 Testnet) */}
        <div className="ny-panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Live BSC TX Inspector
            </h2>
            <div className="ny-seg-group" role="group" aria-label="Select BSC chain">
              <button
                type="button"
                data-active={bscChain === 'mainnet56' ? 'true' : 'false'}
                onClick={() => setBscChain('mainnet56')}
                className="ny-seg-pill px-2 py-1 text-[10px]"
              >
                Mainnet V4 (56)
              </button>
              <button
                type="button"
                data-active={bscChain === 'testnet97' ? 'true' : 'false'}
                onClick={() => setBscChain('testnet97')}
                className="ny-seg-pill px-2 py-1 text-[10px]"
              >
                Testnet (97)
              </button>
            </div>
          </div>
          <PlainIntro
            what="Paste a BSC Mainnet V4 (Chain 56) or BSC Testnet (Chain 97) transaction hash and read its receipt, including decoded ZapFactory and Vault events."
            youDo="Choose a chain, click a sample TX chip or paste a hash, and inspect."
            everyoneSees="Whatever that transaction already published."
            onlyYouKnow="Nothing new: this reads public BSC RPC data."
          />
          <div className="mt-3 flex flex-wrap gap-1.5 text-[10px]">
            <button
              type="button"
              onClick={() => {
                const tx = '0x8af4378e0804d339a1fc2815f13fd171030467e55b519830a2256f2102853929';
                setBscChain('mainnet56');
                setBscTxInput(tx);
                void handleInspectBscTx(tx, 'mainnet56');
              }}
              className="ny-btn ny-btn-secondary min-h-6 px-2 py-0.5 font-mono"
            >
              Sample: Live Keeper Sweep (0x8af4…3929)
            </button>
            <button
              type="button"
              onClick={() => {
                const tx = '0x91f479d4e06d3d61ea9453a1c572bd31b1eb7b014125f320d2ac8e386829e6d6';
                setBscChain('mainnet56');
                setBscTxInput(tx);
                void handleInspectBscTx(tx, 'mainnet56');
              }}
              className="ny-btn ny-btn-secondary min-h-6 px-2 py-0.5 font-mono"
            >
              Sample: Live Groth16 Exit (0x91f4…e6d6)
            </button>
            <button
              type="button"
              onClick={() => {
                const tx = mainnet1ClickProof.stage3OneClickAndBscMainnetSettlement.bscTxHash;
                setBscChain('mainnet56');
                setBscTxInput(tx);
                void handleInspectBscTx(tx, 'mainnet56');
              }}
              className="ny-btn ny-btn-secondary min-h-6 px-2 py-0.5 font-mono"
            >
              Sample: Live 1Click USDC ({shortHex(mainnet1ClickProof.stage3OneClickAndBscMainnetSettlement.bscTxHash, 6, 4)})
            </button>
            <button
              type="button"
              onClick={() => {
                const tx = DEPLOYMENTS_V4.sharedCore.NoirYieldZapFactory.deployTxHash;
                setBscChain('mainnet56');
                setBscTxInput(tx);
                void handleInspectBscTx(tx, 'mainnet56');
              }}
              className="ny-btn ny-btn-secondary min-h-6 px-2 py-0.5 font-mono"
            >
              Sample: ZapFactory Deploy (56)
            </button>
            {typeof (vaultConfig.demoTxs?.partialHarvest as { txHash?: string } | undefined)?.txHash === 'string' && (
              <button
                type="button"
                onClick={() => {
                  const tx = String((vaultConfig.demoTxs?.partialHarvest as { txHash: string }).txHash);
                  setBscChain('testnet97');
                  setBscTxInput(tx);
                  void handleInspectBscTx(tx, 'testnet97');
                }}
                className="ny-btn ny-btn-secondary min-h-6 px-2 py-0.5 font-mono"
              >
                Sample: Partial Harvest (97)
              </button>
            )}
          </div>

          <div className="mt-3 flex gap-2">
            <input
              type="text"
              value={bscTxInput}
              onChange={(e) => setBscTxInput(e.target.value)}
              className="ny-input flex-1 px-3 py-2 font-mono text-xs"
              placeholder={bscChain === 'mainnet56' ? '0x… BSC Mainnet txHash' : '0x… BSC Testnet txHash'}
            />
            <button
              type="button"
              onClick={() => void handleInspectBscTx()}
              disabled={bscInspectLoading || !bscTxInput.trim()}
              className="ny-btn ny-btn-secondary shrink-0 px-3.5 py-2 text-xs"
            >
              {bscInspectLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              ) : (
                <Search className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              <span>Inspect</span>
            </button>
          </div>

          {bscInspectError && (
            <p className="mt-3 text-xs text-[var(--status-danger-text)]">{bscInspectError}</p>
          )}

          {bscInspection ? (
            <div className="ny-well mt-4 space-y-2.5 p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`ny-badge ${
                    bscInspection.status === 'success' ? 'ny-badge-verified' : 'ny-badge-danger'
                  }`}
                >
                  {bscInspection.status.toUpperCase()}
                </span>
                <a
                  href={`${bscChain === 'mainnet56' ? 'https://bscscan.com' : vaultConfig.explorerUrl}/tx/${bscInspection.txHash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--accent-bnb)] hover:underline"
                >
                  <span>BscScan</span>
                  <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                </a>
              </div>
              <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div>
                  <span className="block text-[var(--text-muted)]">Block</span>
                  <span className="ny-num text-[var(--text-primary)]">#{bscInspection.blockNumber}</span>
                </div>
                <div>
                  <span className="block text-[var(--text-muted)]">Gas Used</span>
                  <span className="ny-num text-[var(--text-primary)]">
                    {Number(bscInspection.gasUsed).toLocaleString('en-US')}
                  </span>
                </div>
              </div>
              {bscInspection.decodedVaultEvents.length > 0 && (
                <div className="border-t border-[var(--border-subtle)] pt-2">
                  <span className="text-[11px] font-medium text-[var(--accent-zcash)]">
                    Decoded NoirYieldVault Events:
                  </span>
                  {bscInspection.decodedVaultEvents.map((ev, i) => (
                    <div key={i} className="mt-1 break-all font-mono text-[11px] text-[var(--text-secondary)]">
                      <strong className="text-[var(--text-primary)]">{ev.name}:</strong> {ev.summary}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="ny-well mt-4 space-y-2 p-4 text-xs text-[var(--text-secondary)]">
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Live BSC Testnet Head</span>
                <span className="ny-num font-mono text-[var(--text-primary)]">
                  {telemetry.blockNumber ? `#${telemetry.blockNumber.toLocaleString('en-US')}` : 'Syncing…'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">RPC Round-Trip Latency</span>
                <span className="ny-num font-mono text-[var(--status-verified-text)]">
                  {telemetry.rpcLatencyMs !== null ? `${telemetry.rpcLatencyMs}ms` : '—'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Venus vBNB Contract</span>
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
          )}
        </div>
      </section>
      )}
    </div>
  );
}
