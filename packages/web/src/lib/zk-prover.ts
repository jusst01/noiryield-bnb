import { poseidon2 } from 'poseidon-lite';
import {
  BN254_R,
  assertFieldElement,
  deriveChangeIssuanceId,
  deriveDepositIssuanceId,
  deriveNoteKeys,
} from '@noiryield/zcash-core';
import {
  decodeEventLog,
  encodeAbiParameters,
  keccak256,
  type PublicClient,
} from 'viem';
import { NOIR_YIELD_VAULT_ABI } from './vault-config';

export const TREE_DEPTH = 12;
export const MAX_LEAVES = 1 << TREE_DEPTH; // 4,096 leaves
export const MAX_SHARES_96 = (1n << 96n) - 1n;

/**
 * Deterministic fallback domain used in pre-deploy local WASM proving mode.
 * Once NoirYieldVault is deployed on BSC Testnet, the live on-chain `DOMAIN()`
 * (`Poseidon(chainId, vaultAddress)`) automatically supersedes this value.
 */
export const DEFAULT_LOCAL_DOMAIN = poseidon2([
  97n,
  BigInt('0x4e6f69725969656c645661756c74'),
]);

export const NOTE_BACKUP_VERSION = 1 as const;
export const NOTE_BACKUP_KIND = 'NOIRYIELD_NOTE_BACKUP' as const;

export const ZK_ARTIFACT_URLS = {
  spend: {
    wasm: '/zk/NoirYieldSpend.wasm',
    zkey: '/zk/NoirYieldSpend_final.zkey',
    vkey: '/zk/NoirYieldSpend_vkey.json',
  },
  audit: {
    wasm: '/zk/NoirYieldAudit.wasm',
    zkey: '/zk/NoirYieldAudit_final.zkey',
    vkey: '/zk/NoirYieldAudit_vkey.json',
  },
} as const;

export type NoteStatus = 'active' | 'spent';
export type NoteSource = 'local' | 'judge_relay' | 'wallet' | 'change_note' | 'atomic_lock';

export interface ShieldedNote {
  id: string;
  label: string;
  spendSecret: bigint;
  noteSalt: bigint;
  viewingKey: bigint;
  preCommitment: bigint;
  issuanceId: bigint;
  leaf: bigint;
  nullifierHash: bigint;
  shares: bigint;
  leafIndex: number;
  domain: bigint;
  status: NoteStatus;
  source: NoteSource;
  createdAt: string;
  depositAssetsWei?: bigint;
  depositTxHash?: string;
  harvestTxHash?: string;
}

export interface SerializedShieldedNote {
  id: string;
  label: string;
  spendSecret: string;
  noteSalt: string;
  viewingKey: string;
  preCommitment: string;
  issuanceId: string;
  leaf: string;
  nullifierHash: string;
  shares: string;
  leafIndex: number;
  domain: string;
  status: NoteStatus;
  source: NoteSource;
  createdAt: string;
  depositAssetsWei?: string;
  depositTxHash?: string;
  harvestTxHash?: string;
}

export interface NoteBackupEnvelope {
  v: typeof NOTE_BACKUP_VERSION;
  kind: typeof NOTE_BACKUP_KIND;
  exportedAt: string;
  warning: string;
  notes: SerializedShieldedNote[];
}

export interface WithdrawExtData {
  recipient: `0x${string}`;
  relayer: `0x${string}`;
  relayerFeeBps: bigint;
  exitMode: 0 | 1 | 2;
  zecMemoHash: `0x${string}`;
}

export interface MerkleProof {
  root: bigint;
  pathElements: bigint[];
  pathIndices: number[];
}

export interface Groth16Proof {
  pi_a: [string, string, string];
  pi_b: [[string, string], [string, string], [string, string]];
  pi_c: [string, string, string];
  protocol?: string;
  curve?: string;
}

export interface Groth16Calldata {
  a: [bigint, bigint];
  b: [[bigint, bigint], [bigint, bigint]];
  c: [bigint, bigint];
}

export interface SpendCircuitInput {
  stateRoot: string;
  nullifierHash: string;
  withdrawnShares: string;
  newCommitment: string;
  extDataHash: string;
  domain: string;
  spendSecret: string;
  noteSalt: string;
  issuanceId: string;
  oldShares: string;
  pathElements: string[];
  pathIndices: string[];
  newSpendSecret: string;
  newNoteSalt: string;
  changeShares: string;
}

export interface AuditCircuitInput {
  viewingKey: string;
  depositLeaf: string;
  nullifierHash: string;
  shares: string;
  domain: string;
  spendSecret: string;
  noteSalt: string;
  issuanceId: string;
}

export interface BrowserSpendProofResult {
  proof: Groth16Proof;
  publicSignals: string[];
  calldata: Groth16Calldata;
  extDataHash: bigint;
  root: bigint;
  nullifierHash: bigint;
  withdrawnShares: bigint;
  newCommitment: bigint;
  changeNote: ShieldedNote | null;
  localVerified: boolean;
  provingMs: number;
  verifyMs: number;
}

export interface BrowserAuditProofResult {
  proof: Groth16Proof;
  publicSignals: string[];
  calldata: Groth16Calldata;
  localVerified: boolean;
  provingMs: number;
  verifyMs: number;
}

/**
 * Generates a cryptographically strong non-zero BN254 scalar in browser RAM (or Node WebCrypto).
 */
export function randomFieldElement(): bigint {
  const bytes = new Uint8Array(32);
  for (let attempt = 0; attempt < 32; attempt += 1) {
    globalThis.crypto.getRandomValues(bytes);
    let value = 0n;
    for (const byte of bytes) {
      value = (value << 8n) | BigInt(byte);
    }
    const reduced = value % BN254_R;
    if (reduced > 0n) {
      return reduced;
    }
  }
  throw new Error('Failed to sample non-zero BN254 field element from WebCrypto.');
}

/**
 * Generates a random 32-byte 0x-prefixed hex value via WebCrypto.
 */
export function randomBytes32Hex(): `0x${string}` {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `0x${hex}`;
}

export function createShieldedNote(params: {
  spendSecret?: bigint;
  noteSalt?: bigint;
  issuanceId?: bigint;
  shares: bigint;
  domain: bigint;
  leafIndex: number;
  source?: NoteSource;
  label?: string;
  depositAssetsWei?: bigint;
  depositTxHash?: string;
  id?: string;
}): ShieldedNote {
  if (params.shares <= 0n || params.shares > MAX_SHARES_96) {
    throw new RangeError('shares must be in (0, 2^96 - 1].');
  }
  if (!Number.isInteger(params.leafIndex) || params.leafIndex < 0 || params.leafIndex >= MAX_LEAVES) {
    throw new RangeError(`leafIndex must be an integer in [0, ${MAX_LEAVES - 1}].`);
  }

  const spendSecret = params.spendSecret ?? randomFieldElement();
  const noteSalt = params.noteSalt ?? randomFieldElement();
  const issuanceId = params.issuanceId ?? deriveDepositIssuanceId(BigInt(params.leafIndex + 1));
  assertFieldElement(spendSecret, 'spendSecret', false);
  assertFieldElement(noteSalt, 'noteSalt', false);
  assertFieldElement(issuanceId, 'issuanceId', false);
  assertFieldElement(params.domain, 'domain', false);

  const keys = deriveNoteKeys(spendSecret, noteSalt, params.shares, params.domain, issuanceId);
  const shortLeaf = keys.leaf.toString(16).slice(0, 8);

  return {
    id: params.id ?? `ny-${params.leafIndex}-${shortLeaf}`,
    label: params.label ?? (params.source === 'change_note' ? 'Change-Note' : `Shielded Note #${params.leafIndex}`),
    spendSecret,
    noteSalt,
    viewingKey: keys.viewingKey,
    preCommitment: keys.preCommitment,
    issuanceId: keys.issuanceId,
    leaf: keys.leaf,
    nullifierHash: keys.nullifierHash,
    shares: params.shares,
    leafIndex: params.leafIndex,
    domain: params.domain,
    status: 'active',
    source: params.source ?? 'local',
    createdAt: new Date().toISOString(),
    depositAssetsWei: params.depositAssetsWei,
    depositTxHash: params.depositTxHash,
  };
}

/**
 * Exact Depth-12 incremental Poseidon Merkle tree mirroring NoirYieldVault.sol.
 */
export class PoseidonMerkleTree {
  readonly depth: number;
  readonly zeros: bigint[];
  readonly leaves: bigint[];

  constructor(depth = TREE_DEPTH, initialLeaves: readonly bigint[] = []) {
    this.depth = depth;
    this.zeros = [0n];
    for (let i = 1; i < depth; i += 1) {
      const prev = this.zeros[i - 1]!;
      this.zeros.push(poseidon2([prev, prev]));
    }
    this.leaves = [...initialLeaves];
  }

  clone(): PoseidonMerkleTree {
    return new PoseidonMerkleTree(this.depth, this.leaves);
  }

  insert(leaf: bigint): number {
    if (this.leaves.length >= 1 << this.depth) {
      throw new Error(`Merkle tree is full (max ${1 << this.depth} leaves).`);
    }
    assertFieldElement(leaf, 'leaf', false);
    const idx = this.leaves.length;
    this.leaves.push(leaf);
    return idx;
  }

  getRoot(): bigint {
    if (this.leaves.length === 0) {
      const topZero = this.zeros[this.depth - 1]!;
      return poseidon2([topZero, topZero]);
    }

    let level = [...this.leaves];
    for (let d = 0; d < this.depth; d += 1) {
      const next: bigint[] = [];
      const zero = this.zeros[d]!;
      for (let i = 0; i < level.length; i += 2) {
        const left = level[i]!;
        const right = level[i + 1] ?? zero;
        next.push(poseidon2([left, right]));
      }
      level = next;
    }
    return level[0]!;
  }

  getProof(leafIndex: number): MerkleProof {
    if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= this.leaves.length) {
      throw new RangeError(`leafIndex ${leafIndex} out of bounds (leaves=${this.leaves.length}).`);
    }

    const pathElements: bigint[] = [];
    const pathIndices: number[] = [];
    let level = [...this.leaves];
    let idx = leafIndex;

    for (let d = 0; d < this.depth; d += 1) {
      const zero = this.zeros[d]!;
      const isRight = (idx & 1) === 1;
      const siblingIdx = isRight ? idx - 1 : idx + 1;
      pathElements.push(level[siblingIdx] ?? zero);
      pathIndices.push(isRight ? 1 : 0);

      const next: bigint[] = [];
      for (let i = 0; i < level.length; i += 2) {
        const left = level[i]!;
        const right = level[i + 1] ?? zero;
        next.push(poseidon2([left, right]));
      }
      level = next;
      idx >>= 1;
    }

    return {
      root: level[0]!,
      pathElements,
      pathIndices,
    };
  }
}

export interface DepositLogLeaf {
  leafIndex: number;
  leaf: bigint;
}

export interface ExitLogChangeLeaf {
  hasChangeNote: boolean;
  changeLeafIndex: number;
  newCommitment: bigint;
}

/**
 * Reconstructs the exact Depth-12 Poseidon Merkle tree from BSC `PrivateYieldDeposit`
 * and `PrivateYieldExit` logs, validating strict contiguous leaf indices `0..n-1`.
 */
export function reconstructMerkleTreeFromLogs(
  depositLogs: readonly DepositLogLeaf[],
  exitLogs: readonly ExitLogChangeLeaf[],
): PoseidonMerkleTree {
  const byIndex = new Map<number, bigint>();

  const recordLeaf = (leafIndex: number, leaf: bigint) => {
    if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= MAX_LEAVES) {
      throw new Error(`Invalid leafIndex ${leafIndex} in vault log.`);
    }
    const existing = byIndex.get(leafIndex);
    if (existing !== undefined && existing !== leaf) {
      throw new Error(`Conflicting leaf commitments at leafIndex ${leafIndex}.`);
    }
    byIndex.set(leafIndex, leaf);
  };

  for (const dep of depositLogs) {
    recordLeaf(dep.leafIndex, dep.leaf);
  }
  for (const exit of exitLogs) {
    if (exit.hasChangeNote && exit.newCommitment !== 0n) {
      recordLeaf(exit.changeLeafIndex, exit.newCommitment);
    }
  }

  const tree = new PoseidonMerkleTree(TREE_DEPTH);
  if (byIndex.size === 0) return tree;

  const maxIndex = Math.max(...byIndex.keys());
  for (let i = 0; i <= maxIndex; i += 1) {
    const leaf = byIndex.get(i);
    if (leaf === undefined) {
      throw new Error(`Non-contiguous vault Merkle log gap: missing leafIndex ${i}.`);
    }
    tree.insert(leaf);
  }
  return tree;
}

/**
 * Fetches `PrivateYieldDeposit` + `PrivateYieldExit` logs from BSC Testnet in safe RPC block chunks
 * and verifies parity against `NoirYieldVault.getLastRoot()`.
 */
export async function fetchVaultMerkleTree(
  publicClient: PublicClient,
  vaultAddress: `0x${string}`,
  deployBlock?: number | null,
): Promise<{
  tree: PoseidonMerkleTree;
  onChainRoot: bigint;
  rootMatches: boolean;
  scannedBlocks: number;
  truncatedScan: boolean;
}> {
  const latestBlock = await publicClient.getBlockNumber();
  const envBlockRaw = process.env.NEXT_PUBLIC_DEPLOY_BLOCK?.trim();
  const envDeployBlock =
    envBlockRaw && /^\d+$/.test(envBlockRaw) ? Number.parseInt(envBlockRaw, 10) : null;
  const effectiveDeployBlock =
    deployBlock && deployBlock > 0 ? deployBlock : envDeployBlock && envDeployBlock > 0 ? envDeployBlock : null;

  const isV32Seeded =
    vaultAddress.toLowerCase() === '0xe2b691930a35b048123bd388e26ced1341738f8d';
  const V32_SEED_BLOCK = 151_068_587;
  const V32_SEED_LEAVES: readonly bigint[] = [
    BigInt('18694858188565102475196803296666994111421234885526545766483790096059172676660'),
    BigInt('8759858178124894188343218278769737812131652405774155255167533848146056868807'),
    BigInt('9194561172287379372533523913993105341714823247655084672704779733335103189237'),
    BigInt('13177076693939416693735606284966909512976988936072176302777886544792979040789'),
    BigInt('10137347850601982721580465161177887835631362374096431085321403957222254681319'),
    BigInt('14419474007206899686245422616491852716611934570245356150825969686511821183023'),
  ];

  const latestBlockNum = Number(latestBlock);
  const truncatedScan = !isV32Seeded && effectiveDeployBlock === null && latestBlockNum > 25_000;
  const startBlock = isV32Seeded
    ? V32_SEED_BLOCK + 1
    : effectiveDeployBlock !== null
      ? effectiveDeployBlock
      : latestBlockNum > 25_000
        ? latestBlockNum - 25_000
        : 0;

  // Publicnode allows up to 10,000 blocks per eth_getLogs call; scan in 9,000-block chunks
  // with ONE combined request per chunk and adaptive binary-split fallback.
  const chunkSize = 9_000;
  const depositLeaves: DepositLogLeaf[] = isV32Seeded
    ? V32_SEED_LEAVES.map((leaf, leafIndex) => ({ leaf, leafIndex }))
    : [];
  const exitLeaves: ExitLogChangeLeaf[] = [];

  const getLogsSplit = async (
    from: number,
    to: number,
    attempt = 0,
  ): Promise<Array<{ eventName: string; args: Record<string, unknown> }>> => {
    try {
      const rawLogs = await publicClient.getLogs({
        address: vaultAddress,
        fromBlock: BigInt(from),
        toBlock: BigInt(to),
      });
      const decoded: Array<{ eventName: string; args: Record<string, unknown> }> = [];
      for (const log of rawLogs) {
        try {
          const parsed = decodeEventLog({
            abi: NOIR_YIELD_VAULT_ABI,
            data: log.data,
            topics: log.topics,
          });
          decoded.push({
            eventName: parsed.eventName,
            args: parsed.args as Record<string, unknown>,
          });
        } catch {
          // ignore non-deposit/exit events
        }
      }
      return decoded;
    } catch (err) {
      if (from < to) {
        const mid = Math.floor((from + to) / 2);
        const left = await getLogsSplit(from, mid, attempt);
        const right = await getLogsSplit(mid + 1, to, attempt);
        return [...left, ...right];
      }
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
        return getLogsSplit(from, to, attempt + 1);
      }
      throw err;
    }
  };

  for (let from = startBlock; from <= latestBlockNum; from += chunkSize) {
    const to = from + chunkSize - 1 > latestBlockNum ? latestBlockNum : from + chunkSize - 1;
    const logs = await getLogsSplit(from, to);

    for (const log of logs) {
      if (
        log.eventName === 'PrivateYieldDeposit' &&
        log.args.leaf !== undefined &&
        log.args.leafIndex !== undefined
      ) {
        depositLeaves.push({
          leaf: log.args.leaf as bigint,
          leafIndex: Number(log.args.leafIndex),
        });
      } else if (
        log.eventName === 'PrivateYieldExit' &&
        log.args.hasChangeNote &&
        log.args.newCommitment !== undefined &&
        log.args.changeLeafIndex !== undefined
      ) {
        exitLeaves.push({
          hasChangeNote: true,
          newCommitment: log.args.newCommitment as bigint,
          changeLeafIndex: Number(log.args.changeLeafIndex),
        });
      }
    }
  }

  const tree = reconstructMerkleTreeFromLogs(depositLeaves, exitLeaves);
  const onChainRoot = (await publicClient.readContract({
    address: vaultAddress,
    abi: NOIR_YIELD_VAULT_ABI,
    functionName: 'getLastRoot',
  })) as bigint;

  return {
    tree,
    onChainRoot,
    rootMatches: tree.getRoot() === onChainRoot,
    scannedBlocks: latestBlockNum - startBlock,
    truncatedScan,
  };
}

/**
 * Exact off-chain parity for NoirYieldVault.computeExtDataHash(WithdrawExtData).
 */
export function computeExtDataHash(ext: WithdrawExtData): bigint {
  const encoded = encodeAbiParameters(
    [
      { type: 'address' },
      { type: 'address' },
      { type: 'uint256' },
      { type: 'uint8' },
      { type: 'bytes32' },
    ],
    [ext.recipient, ext.relayer, ext.relayerFeeBps, ext.exitMode, ext.zecMemoHash],
  );
  return BigInt(keccak256(encoded)) % BN254_R;
}

/**
 * Swaps G2 Fp2 coordinates for EVM BN254 ecPairing (0x08) precompile compatibility.
 */
export function formatGroth16Calldata(proof: Groth16Proof): Groth16Calldata {
  return {
    a: [BigInt(proof.pi_a[0]), BigInt(proof.pi_a[1])],
    b: [
      [BigInt(proof.pi_b[0][1]), BigInt(proof.pi_b[0][0])],
      [BigInt(proof.pi_b[1][1]), BigInt(proof.pi_b[1][0])],
    ],
    c: [BigInt(proof.pi_c[0]), BigInt(proof.pi_c[1])],
  };
}

/**
 * Serializes browser-RAM shielded notes into an explicit versioned JSON backup envelope.
 */
export function serializeNoteBackup(notes: readonly ShieldedNote[]): string {
  const envelope: NoteBackupEnvelope = {
    v: NOTE_BACKUP_VERSION,
    kind: NOTE_BACKUP_KIND,
    exportedAt: new Date().toISOString(),
    warning:
      'Contains private spendSecret & noteSalt values. Store offline — anyone with this file can spend active notes.',
    notes: notes.map((note) => ({
      id: note.id,
      label: note.label,
      spendSecret: note.spendSecret.toString(),
      noteSalt: note.noteSalt.toString(),
      viewingKey: note.viewingKey.toString(),
      preCommitment: note.preCommitment.toString(),
      issuanceId: note.issuanceId.toString(),
      leaf: note.leaf.toString(),
      nullifierHash: note.nullifierHash.toString(),
      shares: note.shares.toString(),
      leafIndex: note.leafIndex,
      domain: note.domain.toString(),
      status: note.status,
      source: note.source,
      createdAt: note.createdAt,
      ...(note.depositAssetsWei !== undefined
        ? { depositAssetsWei: note.depositAssetsWei.toString() }
        : {}),
      ...(note.depositTxHash ? { depositTxHash: note.depositTxHash } : {}),
      ...(note.harvestTxHash ? { harvestTxHash: note.harvestTxHash } : {}),
    })),
  };

  return JSON.stringify(envelope, null, 2);
}

function parseRequiredField(raw: unknown, fieldName: string, allowZero = false): bigint {
  if (typeof raw !== 'string' || !/^(?:0x[0-9a-fA-F]+|\d+)$/.test(raw.trim())) {
    throw new Error(`Missing or invalid field "${fieldName}" in note backup.`);
  }
  const value = BigInt(raw.trim());
  assertFieldElement(value, fieldName, allowZero);
  return value;
}

/**
 * Validates and restores a JSON note backup, verifying BN254 scalar ranges and
 * recomputing derived Poseidon keys (`viewingKey`, `preCommitment`, `leaf`, `nullifierHash`)
 * so corrupted or tampered backups are rejected cleanly.
 */
export function parseNoteBackup(rawJson: string): ShieldedNote[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Corrupted JSON: unable to parse note backup file.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid backup format: expected a JSON object.');
  }

  const envelope = parsed as Record<string, unknown>;
  if (envelope.v !== NOTE_BACKUP_VERSION || envelope.kind !== NOTE_BACKUP_KIND) {
    throw new Error(
      `Unsupported note backup schema: expected v=${NOTE_BACKUP_VERSION} and kind="${NOTE_BACKUP_KIND}".`,
    );
  }
  if (!Array.isArray(envelope.notes)) {
    throw new Error('Invalid note backup: "notes" array is missing.');
  }

  return envelope.notes.map((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`Invalid note entry at index ${idx}.`);
    }
    const rec = item as Record<string, unknown>;

    const spendSecret = parseRequiredField(rec.spendSecret, `notes[${idx}].spendSecret`, false);
    const noteSalt = parseRequiredField(rec.noteSalt, `notes[${idx}].noteSalt`, false);
    const viewingKey = parseRequiredField(rec.viewingKey, `notes[${idx}].viewingKey`, false);
    const shares = parseRequiredField(rec.shares, `notes[${idx}].shares`, false);
    const domain = parseRequiredField(rec.domain, `notes[${idx}].domain`, false);

    if (shares > MAX_SHARES_96) {
      throw new Error(`Invalid notes[${idx}].shares: exceeds 96-bit share ceiling.`);
    }

    const leafIndex = rec.leafIndex;
    if (typeof leafIndex !== 'number' || !Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= MAX_LEAVES) {
      throw new Error(`Invalid notes[${idx}].leafIndex: expected integer in [0, ${MAX_LEAVES - 1}].`);
    }

    // Recompute all derived Poseidon commitments to guarantee integrity (V3.1 issuance-bound)
    const issuanceId =
      rec.issuanceId !== undefined
        ? parseRequiredField(rec.issuanceId, `notes[${idx}].issuanceId`, false)
        : deriveDepositIssuanceId(BigInt(leafIndex + 1));
    const derived = deriveNoteKeys(spendSecret, noteSalt, shares, domain, issuanceId);
    if (derived.viewingKey !== viewingKey) {
      throw new Error(`Integrity mismatch on notes[${idx}].viewingKey.`);
    }
    if (rec.preCommitment !== undefined) {
      const parsedPre = parseRequiredField(rec.preCommitment, `notes[${idx}].preCommitment`, false);
      if (parsedPre !== derived.preCommitment) {
        throw new Error(`Integrity mismatch on notes[${idx}].preCommitment.`);
      }
    }
    if (rec.leaf !== undefined) {
      const parsedLeaf = parseRequiredField(rec.leaf, `notes[${idx}].leaf`, false);
      if (parsedLeaf !== derived.leaf) {
        throw new Error(`Integrity mismatch on notes[${idx}].leaf.`);
      }
    }
    if (rec.nullifierHash !== undefined) {
      const parsedNullifier = parseRequiredField(
        rec.nullifierHash,
        `notes[${idx}].nullifierHash`,
        false,
      );
      if (parsedNullifier !== derived.nullifierHash) {
        throw new Error(`Integrity mismatch on notes[${idx}].nullifierHash.`);
      }
    }

    if (rec.status !== undefined && rec.status !== 'active' && rec.status !== 'spent') {
      throw new Error(
        `Invalid notes[${idx}].status: expected "active" or "spent", got "${String(rec.status)}".`,
      );
    }
    const status: NoteStatus = rec.status === 'spent' ? 'spent' : 'active';

    const validSources: readonly NoteSource[] = [
      'local',
      'judge_relay',
      'wallet',
      'change_note',
      'atomic_lock',
    ];
    if (
      rec.source !== undefined &&
      (typeof rec.source !== 'string' || !(validSources as readonly string[]).includes(rec.source))
    ) {
      throw new Error(`Invalid notes[${idx}].source: unsupported value "${String(rec.source)}".`);
    }
    const source: NoteSource = (rec.source as NoteSource | undefined) ?? 'local';

    let depositAssetsWei: bigint | undefined;
    if (typeof rec.depositAssetsWei === 'string' && /^\d+$/.test(rec.depositAssetsWei)) {
      depositAssetsWei = BigInt(rec.depositAssetsWei);
    }

    return {
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id : `ny-${leafIndex}-${idx}`,
      label: typeof rec.label === 'string' && rec.label.trim() ? rec.label : `Restored Note #${leafIndex}`,
      spendSecret,
      noteSalt,
      viewingKey: derived.viewingKey,
      preCommitment: derived.preCommitment,
      issuanceId: derived.issuanceId,
      leaf: derived.leaf,
      nullifierHash: derived.nullifierHash,
      shares,
      leafIndex,
      domain,
      status,
      source,
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : new Date().toISOString(),
      depositAssetsWei,
      depositTxHash: typeof rec.depositTxHash === 'string' ? rec.depositTxHash : undefined,
      harvestTxHash: typeof rec.harvestTxHash === 'string' ? rec.harvestTxHash : undefined,
    };
  });
}

/**
 * Pure witness builder for `NoirYieldSpend(12)` supporting both partial yield harvest
 * (atomic change-note insertion) and full private exit (`newCommitment = 0`).
 */
export function buildSpendCircuitInput(params: {
  note: ShieldedNote;
  merkleProof: MerkleProof;
  withdrawnShares: bigint;
  ext: WithdrawExtData;
  newSpendSecret?: bigint;
  newNoteSalt?: bigint;
  nextChangeLeafIndex?: number;
}): {
  circuitInput: SpendCircuitInput;
  extDataHash: bigint;
  changeShares: bigint;
  newCommitment: bigint;
  changeNote: ShieldedNote | null;
} {
  const { note, merkleProof, withdrawnShares, ext } = params;
  if (withdrawnShares <= 0n || withdrawnShares > note.shares) {
    throw new RangeError('withdrawnShares must be > 0 and <= note.shares.');
  }
  if (merkleProof.pathElements.length !== TREE_DEPTH || merkleProof.pathIndices.length !== TREE_DEPTH) {
    throw new Error(`Merkle proof must have depth ${TREE_DEPTH}.`);
  }

  const changeShares = note.shares - withdrawnShares;
  const extDataHash = computeExtDataHash(ext);

  let newSpendSecret = 0n;
  let newNoteSalt = 0n;
  let newCommitment = 0n;
  let changeNote: ShieldedNote | null = null;

  if (changeShares > 0n) {
    newSpendSecret = params.newSpendSecret ?? randomFieldElement();
    newNoteSalt = params.newNoteSalt ?? randomFieldElement();
    changeNote = createShieldedNote({
      spendSecret: newSpendSecret,
      noteSalt: newNoteSalt,
      issuanceId: deriveChangeIssuanceId(note.nullifierHash),
      shares: changeShares,
      domain: note.domain,
      leafIndex: params.nextChangeLeafIndex ?? note.leafIndex + 1,
      source: 'change_note',
      label: `Change-Note (from #${note.leafIndex})`,
    });
    newCommitment = changeNote.leaf;
  }

  const circuitInput: SpendCircuitInput = {
    stateRoot: merkleProof.root.toString(),
    nullifierHash: note.nullifierHash.toString(),
    withdrawnShares: withdrawnShares.toString(),
    newCommitment: newCommitment.toString(),
    extDataHash: extDataHash.toString(),
    domain: note.domain.toString(),
    spendSecret: note.spendSecret.toString(),
    noteSalt: note.noteSalt.toString(),
    issuanceId: note.issuanceId.toString(),
    oldShares: note.shares.toString(),
    pathElements: merkleProof.pathElements.map((el) => el.toString()),
    pathIndices: merkleProof.pathIndices.map((idx) => idx.toString()),
    newSpendSecret: newSpendSecret.toString(),
    newNoteSalt: newNoteSalt.toString(),
    changeShares: changeShares.toString(),
  };

  return {
    circuitInput,
    extDataHash,
    changeShares,
    newCommitment,
    changeNote,
  };
}

/**
 * Pure witness builder for `NoirYieldAudit()` selective viewing-key disclosure.
 */
export function buildAuditCircuitInput(note: ShieldedNote): AuditCircuitInput {
  return {
    viewingKey: note.viewingKey.toString(),
    depositLeaf: note.leaf.toString(),
    nullifierHash: note.nullifierHash.toString(),
    shares: note.shares.toString(),
    domain: note.domain.toString(),
    spendSecret: note.spendSecret.toString(),
    noteSalt: note.noteSalt.toString(),
    issuanceId: note.issuanceId.toString(),
  };
}

interface SnarkJsBrowserApi {
  groth16: {
    fullProve(
      input: Record<string, string | string[]>,
      wasmUrl: string,
      zkeyUrl: string,
    ): Promise<{ proof: Groth16Proof; publicSignals: string[] }>;
    verify(vkey: Record<string, unknown>, publicSignals: string[], proof: Groth16Proof): Promise<boolean>;
  };
}

const vkeyCache = new Map<'spend' | 'audit', Record<string, unknown>>();

async function loadSnarkJs(): Promise<SnarkJsBrowserApi> {
  // Dynamic import keeps SSR bundles clean and runs strictly in browser memory
  const mod = (await import('snarkjs')) as unknown as SnarkJsBrowserApi & {
    default?: SnarkJsBrowserApi;
  };
  return mod.groth16 ? mod : (mod.default as SnarkJsBrowserApi);
}

async function fetchVerificationKey(circuit: 'spend' | 'audit'): Promise<Record<string, unknown>> {
  const cached = vkeyCache.get(circuit);
  if (cached) return cached;
  const res = await fetch(ZK_ARTIFACT_URLS[circuit].vkey);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${circuit} verifying key (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as Record<string, unknown>;
  vkeyCache.set(circuit, json);
  return json;
}

/**
 * Verifies any BN254 Groth16 proof in browser RAM against the exact static verifying key
 * served from `/zk/*_vkey.json`. Used both for post-prove self-verification and Attack Lab negative controls.
 */
export async function verifyGroth16ProofLocally(
  circuit: 'spend' | 'audit',
  proof: Groth16Proof,
  publicSignals: string[],
): Promise<{ valid: boolean; verifyMs: number }> {
  const snarkjs = await loadSnarkJs();
  const vkey = await fetchVerificationKey(circuit);
  const t0 = performance.now();
  const valid = await snarkjs.groth16.verify(vkey, publicSignals, proof);
  const verifyMs = Math.round(performance.now() - t0);
  return { valid, verifyMs };
}

/**
 * Generates a REAL BN254 Groth16 `NoirYieldSpend` proof in browser RAM via snarkjs WASM.
 * `spendSecret` and `noteSalt` never leave the browser.
 */
export async function generateSpendProofInBrowser(params: {
  note: ShieldedNote;
  merkleProof: MerkleProof;
  withdrawnShares: bigint;
  ext: WithdrawExtData;
  nextChangeLeafIndex?: number;
}): Promise<BrowserSpendProofResult> {
  const prepared = buildSpendCircuitInput(params);
  const snarkjs = await loadSnarkJs();

  const t0 = performance.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    prepared.circuitInput as unknown as Record<string, string | string[]>,
    ZK_ARTIFACT_URLS.spend.wasm,
    ZK_ARTIFACT_URLS.spend.zkey,
  );
  const provingMs = Math.round(performance.now() - t0);

  const { valid: localVerified, verifyMs } = await verifyGroth16ProofLocally(
    'spend',
    proof,
    publicSignals,
  );

  return {
    proof,
    publicSignals,
    calldata: formatGroth16Calldata(proof),
    extDataHash: prepared.extDataHash,
    root: params.merkleProof.root,
    nullifierHash: params.note.nullifierHash,
    withdrawnShares: params.withdrawnShares,
    newCommitment: prepared.newCommitment,
    changeNote: prepared.changeNote,
    localVerified,
    provingMs,
    verifyMs,
  };
}

/**
 * Generates a REAL BN254 Groth16 `NoirYieldAudit` selective viewing-key proof in browser RAM.
 */
export async function generateAuditProofInBrowser(
  note: ShieldedNote,
): Promise<BrowserAuditProofResult> {
  const auditInput = buildAuditCircuitInput(note);
  const snarkjs = await loadSnarkJs();

  const t0 = performance.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    auditInput as unknown as Record<string, string | string[]>,
    ZK_ARTIFACT_URLS.audit.wasm,
    ZK_ARTIFACT_URLS.audit.zkey,
  );
  const provingMs = Math.round(performance.now() - t0);

  const { valid: localVerified, verifyMs } = await verifyGroth16ProofLocally(
    'audit',
    proof,
    publicSignals,
  );

  return {
    proof,
    publicSignals,
    calldata: formatGroth16Calldata(proof),
    localVerified,
    provingMs,
    verifyMs,
  };
}

/**
 * Computes compounded Venus Protocol APY % from `supplyRatePerBlock` (1e18 scale).
 * Venus BSC Testnet JumpRateModelV2 uses 10,512,000 blocks/year nominal scaling.
 */
export function calculateVenusApyPct(ratePerBlockWei: bigint, blocksPerYear = 10_512_000): number {
  const ratePerBlock = Number(ratePerBlockWei) / 1e18;
  if (!Number.isFinite(ratePerBlock) || ratePerBlock <= 0) return 0;
  const apy = (Math.pow(1 + ratePerBlock, blocksPerYear) - 1) * 100;
  return Number.isFinite(apy) ? apy : 0;
}

export function shortHex(value: string | bigint, prefix = 6, suffix = 4): string {
  const str = typeof value === 'bigint' ? `0x${value.toString(16)}` : value;
  if (str.length <= prefix + suffix + 1) return str;
  return `${str.slice(0, prefix)}…${str.slice(-suffix)}`;
}

export function formatWeiToBnb(wei: bigint, decimals = 6): string {
  const whole = wei / 10n ** 18n;
  const frac = (wei % 10n ** 18n).toString().padStart(18, '0').slice(0, decimals);
  return `${whole.toString()}.${frac}`;
}
