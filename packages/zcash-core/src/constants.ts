import { poseidon2, poseidon3 } from 'poseidon-lite';

export const BN254_R =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

export const DOMAIN_VK = 7771337n;
export const DOMAIN_ISSUANCE_DEPOSIT = 7771338n;
export const DOMAIN_ISSUANCE_CHANGE = 7771339n;

export const MAX_ZIP302_MEMO_BYTES = 512;

export const MIN_LOCKTIME_UNIX = 500_000_000;
export const MAX_LOCKTIME_UNIX = 0xffff_ffff;
export const MIN_TIMELOCK_DELTA_SECONDS = 1800;

export const ZATOSHIS_PER_ZEC = 100_000_000n;
export const MAX_ZEC_ZATOSHIS = 21_000_000n * ZATOSHIS_PER_ZEC;

export class InvalidFieldElementError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidFieldElementError';
  }
}

export function assertFieldElement(value: bigint, label: string, allowZero = true): void {
  if (typeof value !== 'bigint') {
    throw new InvalidFieldElementError(`${label} must be a bigint`);
  }
  const min = allowZero ? 0n : 1n;
  if (value < min || value >= BN254_R) {
    throw new InvalidFieldElementError(
      `${label} must satisfy ${min.toString()} <= x < BN254_R`,
    );
  }
}

export interface DerivedNoteKeys {
  viewingKey: bigint;
  preCommitment: bigint;
  issuanceId: bigint;
  noteCommit: bigint;
  leaf: bigint;
  nullifierHash: bigint;
}

export function deriveDepositIssuanceId(noteNonce: bigint): bigint {
  assertFieldElement(noteNonce, 'noteNonce', false);
  return poseidon2([DOMAIN_ISSUANCE_DEPOSIT, noteNonce]);
}

export function deriveChangeIssuanceId(parentNullifierHash: bigint): bigint {
  assertFieldElement(parentNullifierHash, 'parentNullifierHash', false);
  return poseidon2([DOMAIN_ISSUANCE_CHANGE, parentNullifierHash]);
}

export function deriveNoteKeys(
  spendSecret: bigint,
  noteSalt: bigint,
  shares: bigint,
  domain: bigint,
  issuanceId = 1n,
): DerivedNoteKeys {
  assertFieldElement(spendSecret, 'spendSecret');
  assertFieldElement(noteSalt, 'noteSalt');
  assertFieldElement(shares, 'shares');
  assertFieldElement(domain, 'domain');
  assertFieldElement(issuanceId, 'issuanceId', false);

  const viewingKey = poseidon2([spendSecret, DOMAIN_VK]);
  const preCommitment = poseidon2([viewingKey, noteSalt]);
  const noteCommit = poseidon2([preCommitment, issuanceId]);
  const leaf = poseidon3([noteCommit, shares, domain]);
  const nullifierHash = poseidon3([spendSecret, noteSalt, issuanceId]);

  return { viewingKey, preCommitment, issuanceId, noteCommit, leaf, nullifierHash };
}
