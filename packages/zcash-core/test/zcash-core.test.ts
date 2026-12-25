import { describe, expect, it } from 'vitest';
import { sha256 } from '@noble/hashes/sha256';
import { secp256k1 } from '@noble/curves/secp256k1';
import { publicKeyToAddress } from '@noir-wallet/sdk/chains/zcash';
import {
  BN254_R,
  DOMAIN_VK,
  DOMAIN_ISSUANCE_DEPOSIT,
  DOMAIN_ISSUANCE_CHANGE,
  MAX_ZIP302_MEMO_BYTES,
  ONECLICK_ASSETS,
  InvalidFieldElementError,
  InvalidTimelockError,
  InvalidZecAmountError,
  MemoTooLongError,
  TransparentMemoNotAllowedError,
  buildMultiOutputZip321Uri,
  buildOneClickQuoteRequest,
  buildSignedAuditReceipt,
  buildZip321Uri,
  canonicalizeAuditMessage,
  compileZcashHtlcP2sh,
  deriveDepositIssuanceId,
  deriveChangeIssuanceId,
  deriveNoteKeys,
  encodeZip302Memo,
  verifyAuditReceiptSignature,
  type NyLockMemo,
} from '../src/index.js';

function encodeCompactSize(size: number): Uint8Array {
  if (size <= 252) return new Uint8Array([size]);
  if (size <= 65535) {
    return new Uint8Array([253, size & 0xff, (size >> 8) & 0xff]);
  }
  const buf = new Uint8Array(5);
  buf[0] = 254;
  new DataView(buf.buffer).setUint32(1, size, true);
  return buf;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function signZcashMessageForTest(
  message: string,
  privateKeyHex: string,
  compressed = true,
): { signature: string; pubkey: string; address: string } {
  const prefixBytes = new TextEncoder().encode('Zcash Signed Message:\n');
  const msgBytes = new TextEncoder().encode(message);
  const payload = concatBytes(
    encodeCompactSize(prefixBytes.length),
    prefixBytes,
    encodeCompactSize(msgBytes.length),
    msgBytes,
  );
  const digest = sha256(sha256(payload));
  const sig = secp256k1.sign(digest, privateKeyHex, { lowS: true });
  const header = (compressed ? 31 : 27) + sig.recovery;
  const sigBytes = concatBytes(new Uint8Array([header]), sig.toCompactRawBytes());
  const pubkey = bytesToHex(secp256k1.getPublicKey(privateKeyHex, false));
  const address = publicKeyToAddress(pubkey, 'mainnet');
  return {
    signature: bytesToHex(sigBytes),
    pubkey,
    address,
  };
}

function decodeBase64Url(input: string): Uint8Array {
  const padded = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  return Uint8Array.from(Buffer.from(padded, 'base64'));
}

describe('@noiryield/zcash-core', () => {
  it('1. deriveNoteKeys returns deterministic BN254 field elements with nullifierHash !== preCommitment', () => {
    expect(BN254_R).toBe(
      21888242871839275222246405745257275088548364400416034343698204186575808495617n,
    );
    expect(DOMAIN_VK).toBe(7771337n);
    expect(MAX_ZIP302_MEMO_BYTES).toBe(512);

    const a = deriveNoteKeys(123456789n, 987654321n, 1_000_000_000_000_000n, 97n);
    const b = deriveNoteKeys(123456789n, 987654321n, 1_000_000_000_000_000n, 97n);
    expect(a).toEqual(b);

    for (const v of [a.viewingKey, a.preCommitment, a.leaf, a.nullifierHash]) {
      expect(typeof v).toBe('bigint');
      expect(v).toBeGreaterThanOrEqual(0n);
      expect(v).toBeLessThan(BN254_R);
    }
    expect(a.nullifierHash).not.toBe(a.preCommitment);
    expect(a.viewingKey).not.toBe(a.nullifierHash);
  });

  it('2. encodeZip302Memo accepts exact 512 UTF-8 bytes, rejects 513 bytes, and validates preCommitment range', () => {
    const base: NyLockMemo = {
      v: 1,
      kind: 'NY_LOCK',
      preCommitment: '0x1234abcd',
      chainId: 97,
      tag: '',
    };
    const baseLen = new TextEncoder().encode(JSON.stringify(base)).byteLength;
    const exact512: NyLockMemo = { ...base, tag: 'a'.repeat(512 - baseLen) };
    const encoded = encodeZip302Memo(exact512);
    expect(encoded.utf8Bytes).toBe(512);
    expect(encoded.base64url).not.toMatch(/[=+/]/);
    expect(new TextDecoder().decode(decodeBase64Url(encoded.base64url))).toBe(
      JSON.stringify(exact512),
    );

    const over513: NyLockMemo = { ...base, tag: 'a'.repeat(513 - baseLen) };
    expect(() => encodeZip302Memo(over513)).toThrow(MemoTooLongError);

    // Multi-byte UTF-8 character check (e.g., 2 bytes each in UTF-8)
    const multiByteLen = 512 - baseLen;
    const utf8Over: NyLockMemo = {
      ...base,
      tag: 'é'.repeat(Math.ceil(multiByteLen / 2) + 1),
    };
    expect(() => encodeZip302Memo(utf8Over)).toThrow(MemoTooLongError);

    expect(() => encodeZip302Memo({ ...base, preCommitment: '0' })).toThrow(
      InvalidFieldElementError,
    );
    expect(() => encodeZip302Memo({ ...base, preCommitment: '0x0' })).toThrow(
      InvalidFieldElementError,
    );
    expect(() =>
      encodeZip302Memo({ ...base, preCommitment: BN254_R.toString() }),
    ).toThrow(InvalidFieldElementError);
    expect(() =>
      encodeZip302Memo({ ...base, preCommitment: `0x${BN254_R.toString(16)}` }),
    ).toThrow(InvalidFieldElementError);
  });

  it('3. buildZip321Uri encodes a valid u1 shielded URI with unpadded Base64URL memo', () => {
    const memoJson = JSON.stringify({
      v: 1,
      kind: 'NY_LOCK',
      preCommitment: '0x2a',
      chainId: 97,
    });
    const uri = buildZip321Uri({
      address: 'u1example0shielded0orchard0address000000000000000000',
      amountZec: '0.25',
      memo: memoJson,
    });
    expect(uri.startsWith('zcash:u1example0shielded0orchard0address000000000000000000?')).toBe(
      true,
    );
    const params = new URLSearchParams(uri.split('?')[1]);
    expect(params.get('amount')).toBe('0.25');
    const memoParam = params.get('memo');
    expect(memoParam).toBeTruthy();
    expect(memoParam!).not.toMatch(/[=+/]/);
    expect(new TextDecoder().decode(decodeBase64Url(memoParam!))).toBe(memoJson);
  });

  it('4. buildZip321Uri throws TransparentMemoNotAllowedError for t1/t3/tm/t2 addresses with memo', () => {
    const transparentAddresses = [
      't1exampleTransparentP2pkhAddress0000',
      't3exampleTransparentP2shAddress00000',
      'tmexampleTestnetP2pkhAddress0000000',
      't2exampleTestnetP2shAddress00000000',
    ];
    for (const address of transparentAddresses) {
      expect(() =>
        buildZip321Uri({ address, amountZec: '0.1', memo: 'forbidden' }),
      ).toThrow(TransparentMemoNotAllowedError);
      expect(() =>
        buildZip321Uri({ address, amountZec: '0.1', memo: '' }),
      ).toThrow(TransparentMemoNotAllowedError);
      // Memo-free transparent URI must succeed
      expect(buildZip321Uri({ address, amountZec: '0.1' })).toBe(
        `zcash:${address}?amount=0.1`,
      );
    }
  });

  it('5. buildZip321Uri throws InvalidZecAmountError on invalid decimal amounts', () => {
    const badAmounts = ['0', '-0.1', '0.123456789', '21000001', 'NaN', '', '1e-4', '21000000.00000001'];
    for (const amountZec of badAmounts) {
      expect(() =>
        buildZip321Uri({ address: 'u1shieldedtestaddress', amountZec }),
      ).toThrow(InvalidZecAmountError);
    }
  });

  it('6. compileZcashHtlcP2sh compiles valid t3 (mainnet) and t2 (testnet) P2SH scripts with OP_SHA256 + OP_CLTV and memo-free URI', () => {
    const hashlockHex = 'ab'.repeat(32);
    const makerPkhHex = '11'.repeat(20);
    const refundPkhHex = '22'.repeat(20);
    const bscTimelockUnix = 1_766_000_000;
    const locktimeUnix = bscTimelockUnix + 3600;

    const mainnet = compileZcashHtlcP2sh({
      hashlockHex,
      makerPkhHex,
      refundPkhHex,
      locktimeUnix,
      bscTimelockUnix,
      network: 'mainnet',
    });
    expect(mainnet.p2shAddress.startsWith('t3')).toBe(true);
    expect(mainnet.scriptHashHex).toHaveLength(40);
    expect(mainnet.redeemScriptHex.startsWith('63a820')).toBe(true); // OP_IF OP_SHA256 PUSH32
    expect(mainnet.redeemScriptHex).toContain(hashlockHex);
    expect(mainnet.redeemScriptHex).toContain('b17576a914'); // OP_CLTV OP_DROP OP_DUP OP_HASH160 PUSH20
    expect(mainnet.redeemScriptHex.endsWith('88ac68')).toBe(true); // OP_EQUALVERIFY OP_CHECKSIG OP_ENDIF
    expect(mainnet.zip321Uri).toBe(`zcash:${mainnet.p2shAddress}`);
    expect(mainnet.zip321Uri).not.toContain('memo=');

    const testnet = compileZcashHtlcP2sh({
      hashlockHex,
      makerPkhHex,
      refundPkhHex,
      locktimeUnix,
      bscTimelockUnix,
      network: 'testnet',
    });
    expect(testnet.p2shAddress.startsWith('t2')).toBe(true);
    expect(testnet.scriptHashHex).toBe(mainnet.scriptHashHex);
    expect(testnet.zip321Uri).not.toContain('memo=');
  });

  it('7. compileZcashHtlcP2sh enforces locktimeUnix bounds and asymmetric delta >= 1800s', () => {
    const base = {
      hashlockHex: 'cd'.repeat(32),
      makerPkhHex: '33'.repeat(20),
      refundPkhHex: '44'.repeat(20),
      network: 'testnet' as const,
    };
    expect(() =>
      compileZcashHtlcP2sh({ ...base, locktimeUnix: 499_999_999, bscTimelockUnix: 499_000_000 }),
    ).toThrow(InvalidTimelockError);
    expect(() =>
      compileZcashHtlcP2sh({ ...base, locktimeUnix: 0x1_0000_0000, bscTimelockUnix: 1_766_000_000 }),
    ).toThrow(InvalidTimelockError);
    expect(() =>
      compileZcashHtlcP2sh({ ...base, bscTimelockUnix: 1_766_000_000, locktimeUnix: 1_766_001_799 }),
    ).toThrow(InvalidTimelockError);

    // Exact boundary (+1800s) and high uint32 (0x80000000+, requires 5-byte minimal CScriptNum)
    const boundary = compileZcashHtlcP2sh({
      ...base,
      bscTimelockUnix: 1_766_000_000,
      locktimeUnix: 1_766_001_800,
    });
    expect(boundary.p2shAddress.startsWith('t2')).toBe(true);

    const post2038 = compileZcashHtlcP2sh({
      ...base,
      bscTimelockUnix: 0x8000_0000,
      locktimeUnix: 0x8000_0000 + 1800,
    });
    // Minimal CScriptNum for 0x80000708 => push 5 bytes: 05 08 07 00 80 00
    expect(post2038.redeemScriptHex).toContain('050807008000b1');
  });

  it('8. buildMultiOutputZip321Uri puts amount on P2SH output 0 (no memo) and amount.1=0&memo.1=... on shielded output 1', () => {
    const memoJson = JSON.stringify({
      v: 1,
      kind: 'NY_LOCK',
      preCommitment: '0xbeef',
      chainId: 97,
    });
    const uri = buildMultiOutputZip321Uri({
      p2shAddress: 't3exampleP2shOutputZero0000000000',
      amountZec: '0.5',
      shieldedMemoAddress: 'u1exampleShieldedOutputOne00000000',
      memo: memoJson,
    });
    expect(uri.startsWith('zcash:?')).toBe(true);
    const params = new URLSearchParams(uri.split('?')[1]);
    expect(params.get('address')).toBe('t3exampleP2shOutputZero0000000000');
    expect(params.get('amount')).toBe('0.5');
    expect(params.get('memo')).toBeNull();
    expect(params.get('address.1')).toBe('u1exampleShieldedOutputOne00000000');
    expect(params.get('amount.1')).toBe('0');
    const memo1 = params.get('memo.1');
    expect(memo1).toBeTruthy();
    expect(memo1!).not.toMatch(/[=+/]/);
    expect(new TextDecoder().decode(decodeBase64Url(memo1!))).toBe(memoJson);

    expect(() =>
      buildMultiOutputZip321Uri({
        p2shAddress: 't3exampleP2shOutputZero0000000000',
        amountZec: '0.5',
        shieldedMemoAddress: 't1badTransparentMemoOutput000000',
        memo: memoJson,
      }),
    ).toThrow(TransparentMemoNotAllowedError);
  });

  it('9. verifyAuditReceiptSignature validates a real secp256k1/Zcash signature via @noir-wallet/sdk and rejects a 1-byte tampered payload', () => {
    const privKeyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const payload = {
      v: 1 as const,
      kind: 'NOIRYIELD_AUDIT_RECEIPT' as const,
      chainId: 97,
      vaultAddress: '0x000000000000000000000000000000000000dEaD',
      viewingKey: '0x1234',
      depositLeaf: '0x5678',
      nullifierHash: '0x9abc',
      shares: '1000000000',
      realizedYieldWei: '52800000000000',
      issuedAt: '2026-12-18T18:00:00.000Z',
    };
    const message = canonicalizeAuditMessage(payload);
    const { signature, pubkey, address } = signZcashMessageForTest(message, privKeyHex, true);

    const bundle = buildSignedAuditReceipt({
      payload,
      signerAddress: address,
      signerPubkey: pubkey,
      signature,
      signingMode: 'derived',
      network: 'mainnet',
    });

    const ok = verifyAuditReceiptSignature(bundle);
    expect(ok.valid).toBe(true);
    expect(ok.recoveredAddress).toBe(address);
    expect(ok.error).toBeUndefined();

    // Flip 1 byte in realizedYieldWei (5280... -> 5281...)
    const tamperedBundle = {
      ...bundle,
      payload: {
        ...bundle.payload,
        realizedYieldWei: '52810000000000',
      },
    };
    const bad = verifyAuditReceiptSignature(tamperedBundle);
    expect(bad.valid).toBe(false);
    expect(bad.recoveredAddress).not.toBe(address);
  });

  it('10. buildOneClickQuoteRequest produces valid bidirectional nep141:zec.omft.near <-> nep141:bnb.omdep.near payloads', () => {
    expect(ONECLICK_ASSETS.ZEC).toBe('nep141:zec.omft.near');
    expect(ONECLICK_ASSETS.BNB).toBe('nep141:bnb.omdep.near');

    const zecToBnb = buildOneClickQuoteRequest({
      direction: 'ZEC_TO_BNB',
      amount: '10000000',
      recipient: '0x0000000000000000000000000000000000001234',
      refundTo: 'u1refundaddress0000000000000000',
      deadlineIso: '2026-12-18T19:00:00.000Z',
    });
    expect(zecToBnb).toMatchObject({
      dry: true,
      swapType: 'EXACT_INPUT',
      slippageTolerance: 100,
      originAsset: 'nep141:zec.omft.near',
      depositType: 'ORIGIN_CHAIN',
      destinationAsset: 'nep141:bnb.omdep.near',
      amount: '10000000',
      refundTo: 'u1refundaddress0000000000000000',
      refundType: 'ORIGIN_CHAIN',
      recipient: '0x0000000000000000000000000000000000001234',
      recipientType: 'DESTINATION_CHAIN',
      deadline: '2026-12-18T19:00:00.000Z',
    });

    const bnbToZec = buildOneClickQuoteRequest({
      direction: 'BNB_TO_ZEC',
      amount: '200000000000000000',
      recipient: 'u1targetshielded000000000000000',
      refundTo: '0x0000000000000000000000000000000000005678',
      dry: false,
      slippageToleranceBps: 50,
      deadlineIso: '2026-12-18T19:00:00.000Z',
    });
    expect(bnbToZec).toMatchObject({
      dry: false,
      slippageTolerance: 50,
      originAsset: 'nep141:bnb.omdep.near',
      destinationAsset: 'nep141:zec.omft.near',
      amount: '200000000000000000',
      recipient: 'u1targetshielded000000000000000',
      refundTo: '0x0000000000000000000000000000000000005678',
    });
  });

  it('11. buildZip321Uri supports memoEncoding=base64url without double-encoding', () => {
    const encoded = encodeZip302Memo({
      v: 1,
      kind: 'NY_LOCK',
      preCommitment: '0x7b',
      chainId: 97,
    });
    const uri = buildZip321Uri({
      address: 'utest1shieldedtestnet0000000000',
      amountZec: '1.5',
      memo: encoded.base64url,
      memoEncoding: 'base64url',
    });
    const params = new URLSearchParams(uri.split('?')[1]);
    expect(params.get('memo')).toBe(encoded.base64url);
  });

  it('12. verifyAuditReceiptSignature rejects forged/missing signerAddress and tampered canonicalMessage', () => {
    const privKeyHex = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
    const payload = {
      v: 1 as const,
      kind: 'NOIRYIELD_AUDIT_RECEIPT' as const,
      chainId: 97,
      vaultAddress: '0x000000000000000000000000000000000000bEEF',
      viewingKey: '0xaa',
      depositLeaf: '0xbb',
      nullifierHash: '0xcc',
      shares: '42',
      realizedYieldWei: '7',
      issuedAt: '2026-12-18T18:30:00.000Z',
    };
    const message = canonicalizeAuditMessage(payload);
    const { signature, address } = signZcashMessageForTest(message, privKeyHex, false);

    const bundle = buildSignedAuditReceipt({
      payload,
      signerAddress: address,
      signature,
      signingMode: 'derived',
    });
    expect(verifyAuditReceiptSignature(bundle).valid).toBe(true);

    // Mismatched signer address
    expect(verifyAuditReceiptSignature({ ...bundle, signerAddress: 't1WrongAddress00000000000000000000' }).valid).toBe(
      false,
    );
    // Tampered canonicalMessage even when payload unchanged
    expect(verifyAuditReceiptSignature({ ...bundle, canonicalMessage: `${bundle.canonicalMessage} ` }).valid).toBe(
      false,
    );
  });

  it('13. deriveNoteKeys binds unique issuanceId into both leaf and nullifierHash (closes HIGH 1)', () => {
    expect(DOMAIN_ISSUANCE_DEPOSIT).toBe(7771338n);
    expect(DOMAIN_ISSUANCE_CHANGE).toBe(7771339n);

    const id1 = deriveDepositIssuanceId(1n);
    const id2 = deriveDepositIssuanceId(2n);
    const ch1 = deriveChangeIssuanceId(1n);
    expect(id1).not.toBe(id2);
    expect(id1).not.toBe(ch1);

    expect(() => deriveDepositIssuanceId(0n)).toThrow(InvalidFieldElementError);
    expect(() => deriveChangeIssuanceId(0n)).toThrow(InvalidFieldElementError);
    expect(() => deriveNoteKeys(1n, 2n, 3n, 97n, 0n)).toThrow(InvalidFieldElementError);

    const n1 = deriveNoteKeys(123456789n, 987654321n, 1_000_000n, 97n, id1);
    const n2 = deriveNoteKeys(123456789n, 987654321n, 1_000_000n, 97n, id2);
    expect(n1.preCommitment).toBe(n2.preCommitment);
    expect(n1.noteCommit).not.toBe(n2.noteCommit);
    expect(n1.leaf).not.toBe(n2.leaf);
    expect(n1.nullifierHash).not.toBe(n2.nullifierHash);
  });
});
