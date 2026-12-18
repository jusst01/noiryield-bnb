import { verifyMessageSignature } from '@noir-wallet/sdk/chains/zcash';

export interface AuditReceiptPayload {
  v: 1;
  kind: 'NOIRYIELD_AUDIT_RECEIPT';
  chainId: number;
  vaultAddress: string;
  viewingKey: string;
  depositLeaf: string;
  nullifierHash: string;
  shares: string;
  realizedYieldWei: string;
  depositTxHash?: string;
  harvestTxHash?: string;
  zcashTxId?: string;
  issuedAt: string;
}

export interface AuditReceiptInput {
  payload: AuditReceiptPayload;
  signerAddress: string;
  /** Optional 65-byte uncompressed secp256k1 public key hex expected by @noir-wallet/sdk. */
  signerPubkey?: string;
  signature: string;
  signingMode: 'derived';
  network?: 'mainnet' | 'testnet';
}

export interface AuditReceiptBundle {
  payload: AuditReceiptPayload;
  canonicalMessage: string;
  signerAddress: string;
  signerPubkey?: string;
  signature: string;
  signingMode: 'derived';
  network: 'mainnet' | 'testnet';
}

export interface AuditReceiptVerificationResult {
  valid: boolean;
  recoveredAddress: string;
  error?: string;
}

function stableSortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableSortValue);
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return Object.fromEntries(entries.map(([k, v]) => [k, stableSortValue(v)]));
  }
  return value;
}

export function canonicalizeAuditMessage(payload: AuditReceiptPayload): string {
  return JSON.stringify(stableSortValue(payload));
}

export function buildSignedAuditReceipt(input: AuditReceiptInput): AuditReceiptBundle {
  if (input.signingMode !== 'derived') {
    throw new Error('Audit receipts must use signingMode "derived".');
  }
  if (!input.signerAddress) {
    throw new Error('signerAddress is required to build a signed audit receipt.');
  }
  const canonicalMessage = canonicalizeAuditMessage(input.payload);
  return {
    payload: { ...input.payload },
    canonicalMessage,
    signerAddress: input.signerAddress,
    ...(input.signerPubkey !== undefined ? { signerPubkey: input.signerPubkey } : {}),
    signature: input.signature,
    signingMode: input.signingMode,
    network: input.network ?? 'mainnet',
  };
}

export function verifyAuditReceiptSignature(
  bundle: AuditReceiptBundle,
): AuditReceiptVerificationResult {
  if (bundle.signingMode !== 'derived') {
    return {
      valid: false,
      recoveredAddress: '',
      error: 'Audit receipt must use signingMode "derived"',
    };
  }
  if (!bundle.signerAddress) {
    return {
      valid: false,
      recoveredAddress: '',
      error: 'signerAddress is required for audit receipt verification',
    };
  }

  const expectedMessage = canonicalizeAuditMessage(bundle.payload);
  const verification = verifyMessageSignature({
    message: expectedMessage,
    signature: bundle.signature,
    pubkey: bundle.signerPubkey,
    address: bundle.signerAddress,
    network: bundle.network,
  });

  if (bundle.canonicalMessage !== expectedMessage) {
    return {
      valid: false,
      recoveredAddress: verification.recoveredAddress,
      error: 'Audit receipt canonicalMessage does not match payload',
    };
  }

  if (!verification.valid) {
    return {
      valid: false,
      recoveredAddress: verification.recoveredAddress,
      error:
        verification.error ??
        (verification.addressMatch === false
          ? 'Recovered signer address does not match receipt signerAddress'
          : 'Recovered signer public key does not match receipt signerPubkey'),
    };
  }

  return {
    valid: true,
    recoveredAddress: verification.recoveredAddress,
  };
}
