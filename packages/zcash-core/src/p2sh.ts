import { ripemd160 } from '@noble/hashes/ripemd160';
import { sha256 } from '@noble/hashes/sha256';
import {
  MAX_LOCKTIME_UNIX,
  MIN_LOCKTIME_UNIX,
  MIN_TIMELOCK_DELTA_SECONDS,
} from './constants.js';
import { buildZip321Uri } from './zip321.js';

const OP_IF = 0x63;
const OP_ELSE = 0x67;
const OP_ENDIF = 0x68;
const OP_DROP = 0x75;
const OP_DUP = 0x76;
const OP_SHA256 = 0xa8;
const OP_HASH160 = 0xa9;
const OP_EQUALVERIFY = 0x88;
const OP_CHECKSIG = 0xac;
const OP_CHECKLOCKTIMEVERIFY = 0xb1;

const MAINNET_P2SH_PREFIX = new Uint8Array([0x1c, 0xbd]); // t3...
const TESTNET_P2SH_PREFIX = new Uint8Array([0x1c, 0xba]); // t2...
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export class InvalidTimelockError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTimelockError';
  }
}

export class InvalidScriptInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidScriptInputError';
  }
}

export interface ZcashHtlcInput {
  hashlockHex: string;
  makerPkhHex: string;
  refundPkhHex: string;
  locktimeUnix: number;
  bscTimelockUnix: number;
  network: 'mainnet' | 'testnet';
  amountZec?: string;
}

export interface ZcashHtlcResult {
  redeemScriptHex: string;
  scriptHashHex: string;
  p2shAddress: string;
  zip321Uri: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToFixedBytes(hex: string, expectedLength: number, label: string): Uint8Array {
  const clean = hex.toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]+$/.test(clean) || clean.length !== expectedLength * 2) {
    throw new InvalidScriptInputError(
      `${label} must be exactly ${expectedLength} bytes (${expectedLength * 2} hex characters)`,
    );
  }
  const out = new Uint8Array(expectedLength);
  for (let i = 0; i < expectedLength; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export function hash160(data: Uint8Array): Uint8Array {
  return ripemd160(sha256(data));
}

export function base58CheckEncode(payload: Uint8Array): string {
  const checksum = sha256(sha256(payload)).slice(0, 4);
  const bytes = concatBytes(payload, checksum);

  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) + BigInt(byte);
  }

  let encoded = '';
  while (value > 0n) {
    const remainder = Number(value % 58n);
    value /= 58n;
    encoded = BASE58_ALPHABET[remainder] + encoded;
  }

  for (const byte of bytes) {
    if (byte === 0) {
      encoded = `1${encoded}`;
    } else {
      break;
    }
  }
  return encoded;
}

/**
 * Encodes a non-negative integer as minimal signed little-endian CScriptNum.
 * For locktimes >= 0x80000000, appends 0x00 so consensus does not treat the value as negative.
 */
function encodeCScriptNum(value: number): Uint8Array {
  if (value === 0) return new Uint8Array(0);
  const bytes: number[] = [];
  let remaining = BigInt(value);
  while (remaining > 0n) {
    bytes.push(Number(remaining & 0xffn));
    remaining >>= 8n;
  }
  if ((bytes[bytes.length - 1] ?? 0) & 0x80) {
    bytes.push(0x00);
  }
  return Uint8Array.from(bytes);
}

export function compileZcashHtlcP2sh(input: ZcashHtlcInput): ZcashHtlcResult {
  const {
    hashlockHex,
    makerPkhHex,
    refundPkhHex,
    locktimeUnix,
    bscTimelockUnix,
    network,
    amountZec,
  } = input;

  if (!Number.isSafeInteger(locktimeUnix) || !Number.isSafeInteger(bscTimelockUnix)) {
    throw new InvalidTimelockError('locktimeUnix and bscTimelockUnix must be safe integers');
  }
  if (locktimeUnix < MIN_LOCKTIME_UNIX || locktimeUnix > MAX_LOCKTIME_UNIX) {
    throw new InvalidTimelockError(
      `locktimeUnix must be within [${MIN_LOCKTIME_UNIX}, ${MAX_LOCKTIME_UNIX}]`,
    );
  }
  if (locktimeUnix < bscTimelockUnix + MIN_TIMELOCK_DELTA_SECONDS) {
    throw new InvalidTimelockError(
      `locktimeUnix must be at least ${MIN_TIMELOCK_DELTA_SECONDS}s greater than bscTimelockUnix`,
    );
  }

  const hashlock = hexToFixedBytes(hashlockHex, 32, 'hashlockHex');
  const makerPkh = hexToFixedBytes(makerPkhHex, 20, 'makerPkhHex');
  const refundPkh = hexToFixedBytes(refundPkhHex, 20, 'refundPkhHex');
  const cltvBytes = encodeCScriptNum(locktimeUnix);

  const redeemScript = concatBytes(
    new Uint8Array([OP_IF, OP_SHA256, 32]),
    hashlock,
    new Uint8Array([OP_EQUALVERIFY, OP_DUP, OP_HASH160, 20]),
    makerPkh,
    new Uint8Array([OP_EQUALVERIFY, OP_CHECKSIG, OP_ELSE, cltvBytes.length]),
    cltvBytes,
    new Uint8Array([OP_CHECKLOCKTIMEVERIFY, OP_DROP, OP_DUP, OP_HASH160, 20]),
    refundPkh,
    new Uint8Array([OP_EQUALVERIFY, OP_CHECKSIG, OP_ENDIF]),
  );

  const scriptHash = hash160(redeemScript);
  const versionPrefix = network === 'mainnet' ? MAINNET_P2SH_PREFIX : TESTNET_P2SH_PREFIX;
  const p2shAddress = base58CheckEncode(concatBytes(versionPrefix, scriptHash));
  const zip321Uri =
    amountZec !== undefined
      ? buildZip321Uri({ address: p2shAddress, amountZec })
      : `zcash:${p2shAddress}`;

  return {
    redeemScriptHex: bytesToHex(redeemScript),
    scriptHashHex: bytesToHex(scriptHash),
    p2shAddress,
    zip321Uri,
  };
}
