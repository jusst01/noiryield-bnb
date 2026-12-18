import QRCode from 'qrcode';
import {
  BN254_R,
  InvalidFieldElementError,
  MAX_ZEC_ZATOSHIS,
  MAX_ZIP302_MEMO_BYTES,
  ZATOSHIS_PER_ZEC,
} from './constants.js';

export class TransparentMemoNotAllowedError extends Error {
  constructor(address: string) {
    super(
      `ZIP-302 memos cannot be attached to transparent Zcash address "${address}" (t1/t3/tm/t2).`,
    );
    this.name = 'TransparentMemoNotAllowedError';
  }
}

export class InvalidZecAmountError extends Error {
  constructor(amountZec: string, reason: string) {
    super(`Invalid ZEC amount "${amountZec}": ${reason}`);
    this.name = 'InvalidZecAmountError';
  }
}

export class MemoTooLongError extends Error {
  constructor(actualBytes: number) {
    super(
      `ZIP-302 memo exceeds ${MAX_ZIP302_MEMO_BYTES} UTF-8 bytes (got ${actualBytes}).`,
    );
    this.name = 'MemoTooLongError';
  }
}

export class InvalidZcashAddressError extends Error {
  constructor(address: string, reason: string) {
    super(`Invalid Zcash address "${address}": ${reason}`);
    this.name = 'InvalidZcashAddressError';
  }
}

export interface NyLockMemo {
  v: 1;
  kind: 'NY_LOCK';
  preCommitment: string;
  chainId: number;
  tag?: string;
}

export type MemoEncoding = 'utf8' | 'base64url';

export interface Zip321Input {
  address: string;
  amountZec: string;
  memo?: string;
  /** Defaults to 'utf8' (encodes raw UTF-8 text into unpadded Base64URL). Set 'base64url' if passing an already-encoded memo from encodeZip302Memo. */
  memoEncoding?: MemoEncoding;
}

export interface MultiOutputZip321Input {
  p2shAddress: string;
  amountZec: string;
  shieldedMemoAddress: string;
  memo: string;
  memoEncoding?: MemoEncoding;
}

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const UNPADDED_BASE64URL_RE = /^[A-Za-z0-9_-]*$/;
const ZEC_DECIMAL_RE = /^\d+(\.\d{1,8})?$/;
const textEncoder = new TextEncoder();

export function isTransparentZcashAddress(address: string): boolean {
  return /^(t1|t3|tm|t2)/.test(address);
}

export function isShieldedZcashAddress(address: string): boolean {
  return /^(u1|utest1|zs1|ztestsapling1)/.test(address);
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? (bytes[i + 1] ?? 0) : 0;
    const b2 = has2 ? (bytes[i + 2] ?? 0) : 0;

    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64URL_ALPHABET[(triple >> 18) & 0x3f];
    out += BASE64URL_ALPHABET[(triple >> 12) & 0x3f];
    if (has1) out += BASE64URL_ALPHABET[(triple >> 6) & 0x3f];
    if (has2) out += BASE64URL_ALPHABET[triple & 0x3f];
  }
  return out;
}

function base64UrlDecodedLength(encoded: string): number {
  if (!UNPADDED_BASE64URL_RE.test(encoded)) {
    throw new Error('Memo must be unpadded Base64URL (characters A-Z, a-z, 0-9, -, _).');
  }
  const rem = encoded.length % 4;
  if (rem === 1) {
    throw new Error('Invalid unpadded Base64URL length.');
  }
  const fullGroups = Math.floor(encoded.length / 4);
  const extra = rem === 0 ? 0 : rem === 2 ? 1 : 2;
  return fullGroups * 3 + extra;
}

export function validateZecAmount(amountZec: string): string {
  if (typeof amountZec !== 'string' || !ZEC_DECIMAL_RE.test(amountZec)) {
    throw new InvalidZecAmountError(
      String(amountZec),
      'must be a positive decimal string with at most 8 decimal places',
    );
  }
  const [intPartRaw = '0', fracPart = ''] = amountZec.split('.');
  const intPart = intPartRaw.replace(/^0+(?=\d)/, '');
  const zatoshis =
    BigInt(intPart) * ZATOSHIS_PER_ZEC + BigInt(fracPart.padEnd(8, '0'));
  if (zatoshis <= 0n) {
    throw new InvalidZecAmountError(amountZec, 'must be greater than 0');
  }
  if (zatoshis > MAX_ZEC_ZATOSHIS) {
    throw new InvalidZecAmountError(amountZec, 'must not exceed 21,000,000 ZEC');
  }
  return fracPart.length > 0 ? `${intPart}.${fracPart}` : intPart;
}

function parsePreCommitment(value: string): bigint {
  if (typeof value !== 'string' || !/^(0x[0-9a-fA-F]+|\d+)$/.test(value)) {
    throw new InvalidFieldElementError(
      `Invalid preCommitment "${String(value)}": expected decimal or 0x hex string`,
    );
  }
  const parsed = BigInt(value);
  if (parsed <= 0n || parsed >= BN254_R) {
    throw new InvalidFieldElementError('preCommitment must satisfy 0 < preCommitment < BN254_R');
  }
  return parsed;
}

function normalizeMemoParam(memo: string, memoEncoding: MemoEncoding): string {
  if (memoEncoding === 'base64url') {
    const decodedBytes = base64UrlDecodedLength(memo);
    if (decodedBytes > MAX_ZIP302_MEMO_BYTES) {
      throw new MemoTooLongError(decodedBytes);
    }
    return memo;
  }
  const bytes = textEncoder.encode(memo);
  if (bytes.byteLength > MAX_ZIP302_MEMO_BYTES) {
    throw new MemoTooLongError(bytes.byteLength);
  }
  return encodeBase64Url(bytes);
}

export function encodeZip302Memo(payload: NyLockMemo): {
  utf8Bytes: number;
  base64url: string;
} {
  if (payload.v !== 1 || payload.kind !== 'NY_LOCK') {
    throw new Error('NY_LOCK memo must have v: 1 and kind: "NY_LOCK".');
  }
  parsePreCommitment(payload.preCommitment);
  if (!Number.isInteger(payload.chainId) || payload.chainId <= 0) {
    throw new Error('NY_LOCK memo chainId must be a positive integer.');
  }

  const serialized = JSON.stringify(payload);
  const bytes = textEncoder.encode(serialized);
  if (bytes.byteLength > MAX_ZIP302_MEMO_BYTES) {
    throw new MemoTooLongError(bytes.byteLength);
  }
  return {
    utf8Bytes: bytes.byteLength,
    base64url: encodeBase64Url(bytes),
  };
}

export function buildZip321Uri(input: Zip321Input): string {
  const { address, amountZec, memo, memoEncoding = 'utf8' } = input;
  if (!isTransparentZcashAddress(address) && !isShieldedZcashAddress(address)) {
    throw new InvalidZcashAddressError(
      address,
      'expected transparent (t1/t3/tm/t2) or shielded (u1/utest1/zs1/ztestsapling1) prefix',
    );
  }
  const normalizedAmount = validateZecAmount(amountZec);

  if (memo !== undefined) {
    if (isTransparentZcashAddress(address)) {
      throw new TransparentMemoNotAllowedError(address);
    }
    const encodedMemo = normalizeMemoParam(memo, memoEncoding);
    return `zcash:${address}?amount=${normalizedAmount}&memo=${encodedMemo}`;
  }

  return `zcash:${address}?amount=${normalizedAmount}`;
}

export function buildMultiOutputZip321Uri(input: MultiOutputZip321Input): string {
  const {
    p2shAddress,
    amountZec,
    shieldedMemoAddress,
    memo,
    memoEncoding = 'utf8',
  } = input;

  if (!isTransparentZcashAddress(p2shAddress)) {
    throw new InvalidZcashAddressError(
      p2shAddress,
      'output 0 must be a transparent P2SH Zcash address',
    );
  }
  if (isTransparentZcashAddress(shieldedMemoAddress)) {
    throw new TransparentMemoNotAllowedError(shieldedMemoAddress);
  }
  if (!isShieldedZcashAddress(shieldedMemoAddress)) {
    throw new InvalidZcashAddressError(
      shieldedMemoAddress,
      'output 1 must be a shielded Zcash address (u1/utest1/zs1/ztestsapling1)',
    );
  }

  const normalizedAmount = validateZecAmount(amountZec);
  const encodedMemo = normalizeMemoParam(memo, memoEncoding);

  return `zcash:?address=${p2shAddress}&amount=${normalizedAmount}&address.1=${shieldedMemoAddress}&amount.1=0&memo.1=${encodedMemo}`;
}

export async function renderZip321QrDataUrl(uri: string): Promise<string> {
  return QRCode.toDataURL(uri, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 280,
  });
}
