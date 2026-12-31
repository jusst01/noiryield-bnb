import { poseidon2 } from 'poseidon-lite';
import { BN254_R, deriveNoteKeys } from '@noiryield/zcash-core';
import { keccak256, toBytes } from 'viem';

export const NOIRYIELD_SIGNIN_MESSAGE = [
  'NoirYield Private Note Vault Sign-In',
  'Action: Derive your local shielded note keys inside browser RAM.',
  'Cost: 0 gas · 0 on-chain transactions · 0 bytes transmitted to any server.',
  'Protocol: NoirYield V4 (BSC Mainnet Chain 56 + Zcash)',
].join('\n');

export interface DeterministicNoteSlot {
  slotIndex: number;
  spendSecret: bigint;
  noteSalt: bigint;
  preCommitment: bigint;
  viewingKey: bigint;
}

/**
 * Derives a non-zero BN254 master seed from a deterministic NoirWallet signature.
 * The signature and derived seed remain strictly in browser RAM.
 */
export function deriveMasterSeedFromSignature(signature: string): bigint {
  const trimmed = signature.trim();
  if (!trimmed) {
    throw new Error('Empty signature: cannot derive deterministic note seed.');
  }
  const hashed = BigInt(keccak256(toBytes(trimmed))) % BN254_R;
  return hashed === 0n ? 1n : hashed;
}

/**
 * Deterministically derives a note's `spendSecret`, `noteSalt`, `preCommitment`,
 * and `viewingKey` for a given `(masterSeed, vaultDomain, slotIndex)`.
 * Re-signing the same message on any browser recovers the exact same slots.
 */
export function deriveDeterministicNoteSlot(
  masterSeed: bigint,
  domain: bigint,
  slotIndex: number,
): DeterministicNoteSlot {
  if (masterSeed <= 0n || masterSeed >= BN254_R) {
    throw new RangeError('masterSeed must be a non-zero BN254 field element.');
  }
  if (domain <= 0n || domain >= BN254_R) {
    throw new RangeError('domain must be a non-zero BN254 field element.');
  }
  if (!Number.isInteger(slotIndex) || slotIndex < 0) {
    throw new RangeError('slotIndex must be a non-negative integer.');
  }

  const rawSecret = poseidon2([masterSeed, poseidon2([domain, BigInt(slotIndex * 2 + 1)])]);
  const spendSecret = rawSecret === 0n ? 1n : rawSecret;

  const rawSalt = poseidon2([masterSeed, poseidon2([domain, BigInt(slotIndex * 2 + 2)])]);
  const noteSalt = rawSalt === 0n ? 1n : rawSalt;

  const keys = deriveNoteKeys(spendSecret, noteSalt, 1n, domain, 1n);

  return {
    slotIndex,
    spendSecret,
    noteSalt,
    preCommitment: keys.preCommitment,
    viewingKey: keys.viewingKey,
  };
}

/**
 * Finds the first unused deterministic slot for a vault by skipping any
 * `preCommitment` already present on-chain or in local storage.
 */
export function findNextDeterministicSlot(
  masterSeed: bigint,
  domain: bigint,
  usedPreCommitments: ReadonlySet<string>,
  maxSlots = 16,
): DeterministicNoteSlot {
  for (let i = 0; i < maxSlots; i += 1) {
    const slot = deriveDeterministicNoteSlot(masterSeed, domain, i);
    if (!usedPreCommitments.has(slot.preCommitment.toString())) {
      return slot;
    }
  }
  return deriveDeterministicNoteSlot(masterSeed, domain, maxSlots);
}
