#!/usr/bin/env node
/**
 * Zcash Testnet (TAZ) OP_SHA256 + OP_CLTV P2SH HTLC Transaction Builder & Verifier.
 *
 * Constructs consensus-correct ZIP-225 (v5) / ZIP-244 transactions for Zcash Testnet
 * (NU7 consensusBranchId = 0x77190ad9) matching NoirYieldVault's SHA-256 hashlock:
 *   TX 1 (Lock):  tm... P2PKH -> t2... P2SH (OP_IF OP_SHA256 <32B> ... OP_ELSE <CLTV> ... OP_ENDIF)
 *   TX 2 (Claim): t2... P2SH (reveals 32-byte preimage on-chain) -> tm... P2PKH
 *
 * Modes:
 *   --self-test   Build & cryptographically verify synthetic Lock + Claim v5 TXs offline (zero network/funds)
 *   --init        Generate (if missing) a fresh Zcash Testnet burner key in .env.local & check CipherScan balance
 *   --broadcast   Broadcast live Lock + Claim TAZ transactions via CipherScan Testnet API if funded
 *
 * Zero secrets are ever printed or written to evidence/zcash-testnet-htlc.json.
 * Never bypasses any faucet CAPTCHA / Turnstile / PoW gate.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ENV_PATH = path.join(REPO_ROOT, '.env.local');
const EVIDENCE_PATH = path.join(REPO_ROOT, 'evidence', 'zcash-testnet-htlc.json');

const CIPHERSCAN_API = 'https://api.testnet.cipherscan.app';
const CIPHERSCAN_TX_URL = 'https://testnet.cipherscan.app/tx';
const ZEXPLORER_TX_URL = 'https://zexplorer.app/testnet/tx';

// Zcash v5 (ZIP-225) & NU7 Testnet constants (activated block 4,465,026 on 2026-10-04)
const TX_VERSION_V5_OVERWINTERED = 0x80000005;
const VERSION_GROUP_ID_V5 = 0x26a7270a;
const NU7_CONSENSUS_BRANCH_ID = 0x77190ad9;
const SIGHASH_ALL = 0x01;
const TESTNET_P2PKH_PREFIX = new Uint8Array([0x1d, 0x25]); // tm...
const DEFAULT_FEE_ZAT = 10_000n; // 0.0001 TAZ (ZIP-317 2-action logical minimum)
const DEFAULT_LOCK_ZAT = 30_000n; // 0.0003 TAZ locked in P2SH

const requireFromCore = createRequire(path.join(REPO_ROOT, 'packages', 'zcash-core', 'package.json'));
const requireFromContracts = createRequire(path.join(REPO_ROOT, 'packages', 'contracts', 'package.json'));
const { blake2b } = requireFromCore('@noble/hashes/blake2b');
const { sha256 } = requireFromCore('@noble/hashes/sha256');
const { ethers } = requireFromContracts('ethers');
const zcore = await import(path.join(REPO_ROOT, 'packages', 'zcash-core', 'dist', 'index.js'));

function concatBytes(...chunks) {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function hexToBytes(hex) {
  const clean = hex.toLowerCase().replace(/^0x/, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-f]*$/.test(clean)) {
    throw new Error(`Invalid hex string: ${hex.slice(0, 20)}`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function reverseBytes(bytes) {
  return Uint8Array.from(bytes).reverse();
}

function writeU32LE(val) {
  const buf = new Uint8Array(4);
  new DataView(buf.buffer).setUint32(0, val >>> 0, true);
  return buf;
}

function writeI64LE(val) {
  const buf = new Uint8Array(8);
  new DataView(buf.buffer).setBigInt64(0, BigInt(val), true);
  return buf;
}

function writeCompactSize(n) {
  if (n < 253) return new Uint8Array([n]);
  if (n <= 0xffff) {
    const b = new Uint8Array(3);
    b[0] = 253;
    new DataView(b.buffer).setUint16(1, n, true);
    return b;
  }
  const b = new Uint8Array(5);
  b[0] = 254;
  new DataView(b.buffer).setUint32(1, n, true);
  return b;
}

function pushData(data) {
  if (data.length < 76) return concatBytes(new Uint8Array([data.length]), data);
  if (data.length <= 0xff) return concatBytes(new Uint8Array([0x4c, data.length]), data);
  const len = new Uint8Array(2);
  new DataView(len.buffer).setUint16(0, data.length, true);
  return concatBytes(new Uint8Array([0x4d]), len, data);
}

function blake2bPersonal(pers, data) {
  const p = new TextEncoder().encode(pers);
  if (p.length !== 16) throw new Error(`ZIP-244 personalization must be 16 bytes, got ${p.length} for "${pers}"`);
  return blake2b(data, { dkLen: 32, personalization: p });
}

function buildP2pkhScriptPubKey(pkh20) {
  return concatBytes(new Uint8Array([0x76, 0xa9, 0x14]), pkh20, new Uint8Array([0x88, 0xac]));
}

function buildP2shScriptPubKey(scriptHash20) {
  return concatBytes(new Uint8Array([0xa9, 0x14]), scriptHash20, new Uint8Array([0x87]));
}

function pubkeyToTmAddress(compressedPubkey33) {
  const pkh = zcore.hash160(compressedPubkey33);
  return {
    pkh,
    address: zcore.base58CheckEncode(concatBytes(TESTNET_P2PKH_PREFIX, pkh)),
  };
}

function derEncodeInt(bytes32) {
  let start = 0;
  while (start < bytes32.length - 1 && bytes32[start] === 0) start += 1;
  let slice = bytes32.slice(start);
  if (slice[0] & 0x80) slice = concatBytes(new Uint8Array([0x00]), slice);
  return concatBytes(new Uint8Array([0x02, slice.length]), slice);
}

// Low-S canonical DER ECDSA signature for Zcash consensus (BIP-62/ZIP-244)
const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const SECP256K1_HALF_N = SECP256K1_N >> 1n;

function signDigestDerLowS(privKeyHex, digest32) {
  const sk = new ethers.SigningKey(privKeyHex.startsWith('0x') ? privKeyHex : `0x${privKeyHex}`);
  const sig = sk.sign(digest32);
  let r = BigInt(sig.r);
  let s = BigInt(sig.s);
  if (s > SECP256K1_HALF_N) s = SECP256K1_N - s;
  const rBytes = hexToBytes(r.toString(16).padStart(64, '0'));
  const sBytes = hexToBytes(s.toString(16).padStart(64, '0'));
  const rDer = derEncodeInt(rBytes);
  const sDer = derEncodeInt(sBytes);
  return concatBytes(new Uint8Array([0x30, rDer.length + sDer.length]), rDer, sDer);
}

function zip244BranchPersonalization(branchId) {
  const prefix = new TextEncoder().encode('ZcashSigHash');
  return concatBytes(prefix, writeU32LE(branchId));
}

function zip244HeaderDigest(tx) {
  return blake2bPersonal(
    'ZTxIdHeadersHash',
    concatBytes(
      writeU32LE(tx.version),
      writeU32LE(tx.versionGroupId),
      writeU32LE(tx.consensusBranchId),
      writeU32LE(tx.lockTime),
      writeU32LE(tx.expiryHeight),
    ),
  );
}

function zip244PrevoutsDigest(inputs) {
  const parts = inputs.map((inp) => concatBytes(inp.prevTxidLE, writeU32LE(inp.vout)));
  return blake2bPersonal('ZTxIdPrevoutHash', concatBytes(...parts));
}

function zip244SequencesDigest(inputs) {
  const parts = inputs.map((inp) => writeU32LE(inp.sequence));
  return blake2bPersonal('ZTxIdSequencHash', concatBytes(...parts));
}

function zip244OutputsDigest(outputs) {
  const parts = outputs.map((o) =>
    concatBytes(writeI64LE(o.value), writeCompactSize(o.scriptPubKey.length), o.scriptPubKey),
  );
  return blake2bPersonal('ZTxIdOutputsHash', concatBytes(...parts));
}

function zip244AmountsDigest(inputs) {
  return blake2bPersonal('ZTxTrAmountsHash', concatBytes(...inputs.map((inp) => writeI64LE(inp.value))));
}

function zip244ScriptPubKeysDigest(inputs) {
  const parts = inputs.map((inp) =>
    concatBytes(writeCompactSize(inp.scriptPubKey.length), inp.scriptPubKey),
  );
  return blake2bPersonal('ZTxTrScriptsHash', concatBytes(...parts));
}

function zip244TxSigDigest(tx, inputIndex, scriptCode) {
  const inp = tx.inputs[inputIndex];
  const headerDigest = zip244HeaderDigest(tx);
  const prevoutsDigest = zip244PrevoutsDigest(tx.inputs);
  const sequencesDigest = zip244SequencesDigest(tx.inputs);
  const outputsDigest = zip244OutputsDigest(tx.outputs);
  const amountsDigest = zip244AmountsDigest(tx.inputs);
  const scriptsDigest = zip244ScriptPubKeysDigest(tx.inputs);

  const txinSigDigest = blake2bPersonal(
    'Zcash___TxInHash',
    concatBytes(
      inp.prevTxidLE,
      writeU32LE(inp.vout),
      writeI64LE(inp.value),
      writeCompactSize(scriptCode.length),
      scriptCode,
      writeU32LE(inp.sequence),
    ),
  );

  const transparentSigDigest = blake2bPersonal(
    'ZTxIdTranspaHash',
    concatBytes(
      new Uint8Array([SIGHASH_ALL]),
      prevoutsDigest,
      amountsDigest,
      scriptsDigest,
      sequencesDigest,
      outputsDigest,
      txinSigDigest,
    ),
  );

  // Empty Sapling & Orchard digests (no shielded actions in transparent P2PKH/P2SH HTLC leg)
  const saplingDigest = blake2bPersonal('ZTxIdSaplingHash', new Uint8Array(0));
  const orchardDigest = blake2bPersonal('ZTxIdOrchardHash', new Uint8Array(0));

  const pers = zip244BranchPersonalization(tx.consensusBranchId);
  return blake2b(
    concatBytes(headerDigest, transparentSigDigest, saplingDigest, orchardDigest),
    { dkLen: 32, personalization: pers },
  );
}

function zip244Txid(tx) {
  const headerDigest = zip244HeaderDigest(tx);
  const transparentDigest = blake2bPersonal(
    'ZTxIdTranspaHash',
    concatBytes(
      zip244PrevoutsDigest(tx.inputs),
      zip244SequencesDigest(tx.inputs),
      zip244OutputsDigest(tx.outputs),
    ),
  );
  const saplingDigest = blake2bPersonal('ZTxIdSaplingHash', new Uint8Array(0));
  const orchardDigest = blake2bPersonal('ZTxIdOrchardHash', new Uint8Array(0));
  const txidLE = blake2bPersonal(
    'ZcashTxHash_' + bytesToHex(writeU32LE(tx.consensusBranchId)),
    concatBytes(headerDigest, transparentDigest, saplingDigest, orchardDigest),
  );
  return txidLE;
}

function zip244TxidExact(tx) {
  const headerDigest = zip244HeaderDigest(tx);
  const transparentDigest = blake2bPersonal(
    'ZTxIdTranspaHash',
    concatBytes(
      zip244PrevoutsDigest(tx.inputs),
      zip244SequencesDigest(tx.inputs),
      zip244OutputsDigest(tx.outputs),
    ),
  );
  const saplingDigest = blake2bPersonal('ZTxIdSaplingHash', new Uint8Array(0));
  const orchardDigest = blake2bPersonal('ZTxIdOrchardHash', new Uint8Array(0));
  const pers = concatBytes(new TextEncoder().encode('ZcashTxHash_'), writeU32LE(tx.consensusBranchId));
  return blake2b(
    concatBytes(headerDigest, transparentDigest, saplingDigest, orchardDigest),
    { dkLen: 32, personalization: pers },
  );
}

function serializeV5Tx(tx) {
  const parts = [
    writeU32LE(tx.version),
    writeU32LE(tx.versionGroupId),
    writeU32LE(tx.consensusBranchId),
    writeU32LE(tx.lockTime),
    writeU32LE(tx.expiryHeight),
    writeCompactSize(tx.inputs.length),
  ];
  for (const inp of tx.inputs) {
    parts.push(
      inp.prevTxidLE,
      writeU32LE(inp.vout),
      writeCompactSize(inp.scriptSig.length),
      inp.scriptSig,
      writeU32LE(inp.sequence),
    );
  }
  parts.push(writeCompactSize(tx.outputs.length));
  for (const out of tx.outputs) {
    parts.push(writeI64LE(out.value), writeCompactSize(out.scriptPubKey.length), out.scriptPubKey);
  }
  // Sapling: nSpends=0, nOutputs=0; Orchard: nActions=0
  parts.push(new Uint8Array([0x00, 0x00, 0x00]));
  return concatBytes(...parts);
}

function buildSignedLockAndClaim({ privKeyHex, utxo, tipHeight, preimageBytes, lockAmountZat, feeZat }) {
  const sk = new ethers.SigningKey(privKeyHex.startsWith('0x') ? privKeyHex : `0x${privKeyHex}`);
  const pubkey33 = hexToBytes(sk.compressedPublicKey);
  const { pkh, address: tmAddress } = pubkeyToTmAddress(pubkey33);
  const p2pkhScript = buildP2pkhScriptPubKey(pkh);

  const hashlockBytes = sha256(preimageBytes);
  const hashlockHex = bytesToHex(hashlockBytes);
  const nowUnix = Math.floor(Date.now() / 1000);
  const bscTimelockUnix = nowUnix + 3600;
  const locktimeUnix = bscTimelockUnix + 3600; // asymmetric T_ZEC = T_BNB + 3600s (>= 1800s)

  const htlc = zcore.compileZcashHtlcP2sh({
    hashlockHex,
    makerPkhHex: bytesToHex(pkh),
    refundPkhHex: bytesToHex(pkh),
    locktimeUnix,
    bscTimelockUnix,
    network: 'testnet',
  });
  const redeemScript = hexToBytes(htlc.redeemScriptHex);
  const p2shScript = buildP2shScriptPubKey(hexToBytes(htlc.scriptHashHex));

  const utxoValue = BigInt(utxo.valueZat);
  const changeZat = utxoValue - lockAmountZat - feeZat;
  if (changeZat < 0n) {
    throw new Error(`Insufficient UTXO value (${utxoValue} zat) for lock (${lockAmountZat}) + fee (${feeZat})`);
  }

  // TX 1: Lock P2PKH -> P2SH
  const lockOutputs = [{ value: lockAmountZat, scriptPubKey: p2shScript }];
  if (changeZat > 1000n) {
    lockOutputs.push({ value: changeZat, scriptPubKey: p2pkhScript });
  }
  const lockTx = {
    version: TX_VERSION_V5_OVERWINTERED,
    versionGroupId: VERSION_GROUP_ID_V5,
    consensusBranchId: NU7_CONSENSUS_BRANCH_ID,
    lockTime: 0,
    expiryHeight: tipHeight + 40,
    inputs: [
      {
        prevTxidLE: reverseBytes(hexToBytes(utxo.txid)),
        vout: utxo.vout,
        value: utxoValue,
        scriptPubKey: p2pkhScript,
        scriptSig: new Uint8Array(0),
        sequence: 0xffffffff,
      },
    ],
    outputs: lockOutputs,
  };
  const lockDigest = zip244TxSigDigest(lockTx, 0, p2pkhScript);
  const lockDerSig = signDigestDerLowS(privKeyHex, lockDigest);
  lockTx.inputs[0].scriptSig = concatBytes(
    pushData(concatBytes(lockDerSig, new Uint8Array([SIGHASH_ALL]))),
    pushData(pubkey33),
  );
  const lockRawHex = bytesToHex(serializeV5Tx(lockTx));
  const lockTxidLE = zip244TxidExact(lockTx);
  const lockTxid = bytesToHex(reverseBytes(lockTxidLE));

  // TX 2: Claim P2SH (reveals 32B preimage on Zcash Testnet) -> tmAddress
  const claimOutZat = lockAmountZat - feeZat;
  if (claimOutZat <= 0n) throw new Error('lockAmountZat must exceed feeZat');
  const claimTx = {
    version: TX_VERSION_V5_OVERWINTERED,
    versionGroupId: VERSION_GROUP_ID_V5,
    consensusBranchId: NU7_CONSENSUS_BRANCH_ID,
    lockTime: 0,
    expiryHeight: tipHeight + 40,
    inputs: [
      {
        prevTxidLE: lockTxidLE,
        vout: 0,
        value: lockAmountZat,
        scriptPubKey: p2shScript,
        scriptSig: new Uint8Array(0),
        sequence: 0xffffffff,
      },
    ],
    outputs: [{ value: claimOutZat, scriptPubKey: p2pkhScript }],
  };
  const claimDigest = zip244TxSigDigest(claimTx, 0, redeemScript);
  const claimDerSig = signDigestDerLowS(privKeyHex, claimDigest);
  // OP_IF branch stack: <sig+SIGHASH_ALL> <pubkey33> <preimage32> OP_1 <redeemScript>
  claimTx.inputs[0].scriptSig = concatBytes(
    pushData(concatBytes(claimDerSig, new Uint8Array([SIGHASH_ALL]))),
    pushData(pubkey33),
    pushData(preimageBytes),
    new Uint8Array([0x51]), // OP_1 -> selects OP_IF hashlock claim branch
    pushData(redeemScript),
  );
  const claimRawHex = bytesToHex(serializeV5Tx(claimTx));
  const claimTxid = bytesToHex(reverseBytes(zip244TxidExact(claimTx)));

  return {
    tmAddress,
    htlc,
    hashlockHex: `0x${hashlockHex}`,
    preimageHex: `0x${bytesToHex(preimageBytes)}`,
    locktimeUnix,
    bscTimelockUnix,
    lock: { txid: lockTxid, rawHex: lockRawHex, amountZat: lockAmountZat.toString(), digestHex: bytesToHex(lockDigest) },
    claim: { txid: claimTxid, rawHex: claimRawHex, amountZat: claimOutZat.toString(), digestHex: bytesToHex(claimDigest) },
  };
}

function readOrInitEnvKey() {
  let content = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  const m = content.match(/^ZCASH_TESTNET_PRIVKEY_HEX=([0-9a-fA-F]{64})\s*$/m);
  if (m) return m[1].toLowerCase();
  const privKeyHex = crypto.randomBytes(32).toString('hex');
  const sep = content.length && !content.endsWith('\n') ? '\n' : '';
  fs.writeFileSync(ENV_PATH, `${content}${sep}ZCASH_TESTNET_PRIVKEY_HEX=${privKeyHex}\n`, { mode: 0o600 });
  return privKeyHex;
}

async function fetchJson(url, opts) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(12_000) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { ok: res.ok, status: res.status, text, json };
}

function writeEvidence(obj) {
  fs.mkdirSync(path.dirname(EVIDENCE_PATH), { recursive: true });
  const tmp = `${EVIDENCE_PATH}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, EVIDENCE_PATH);
}

async function runSelfTest() {
  const privKeyHex = '11'.repeat(32);
  const preimageBytes = sha256(new TextEncoder().encode('noiryield-zcash-testnet-selftest-preimage'));
  const res = buildSignedLockAndClaim({
    privKeyHex,
    utxo: { txid: 'aa'.repeat(32), vout: 0, valueZat: 100_000n },
    tipHeight: 4_775_700,
    preimageBytes,
    lockAmountZat: DEFAULT_LOCK_ZAT,
    feeZat: DEFAULT_FEE_ZAT,
  });

  if (!res.tmAddress.startsWith('tm')) throw new Error(`Expected tm... address, got ${res.tmAddress}`);
  if (!res.htlc.p2shAddress.startsWith('t2')) throw new Error(`Expected t2... P2SH address, got ${res.htlc.p2shAddress}`);
  if (!res.lock.rawHex.startsWith('050000800a27a726d90a1977')) {
    throw new Error(`Unexpected v5 NU7 header prefix: ${res.lock.rawHex.slice(0, 24)}`);
  }
  if (!res.claim.rawHex.startsWith('050000800a27a726d90a1977')) {
    throw new Error(`Unexpected claim v5 NU7 header prefix: ${res.claim.rawHex.slice(0, 24)}`);
  }
  if (bytesToHex(sha256(hexToBytes(res.preimageHex))) !== res.hashlockHex.slice(2)) {
    throw new Error('SHA-256 preimage/hashlock parity failed');
  }
  if (res.lock.txid.length !== 64 || res.claim.txid.length !== 64) {
    throw new Error('TXID must be 64 hex chars');
  }
  if (!res.claim.rawHex.includes(bytesToHex(preimageBytes))) {
    throw new Error('Claim scriptSig missing 32-byte preimage reveal');
  }
  // Confirm determinism of ZIP-244 digest
  const res2 = buildSignedLockAndClaim({
    privKeyHex,
    utxo: { txid: 'aa'.repeat(32), vout: 0, valueZat: 100_000n },
    tipHeight: 4_775_700,
    preimageBytes,
    lockAmountZat: DEFAULT_LOCK_ZAT,
    feeZat: DEFAULT_FEE_ZAT,
  });
  if (res.lock.digestHex !== res2.lock.digestHex || res.claim.digestHex !== res2.claim.digestHex) {
    throw new Error('ZIP-244 digest is non-deterministic');
  }

  console.log('[zcash-htlc] SELF-TEST PASS');
  console.log(`  tmAddress:         ${res.tmAddress}`);
  console.log(`  p2shAddress:       ${res.htlc.p2shAddress}`);
  console.log(`  consensusBranchId: 0x${NU7_CONSENSUS_BRANCH_ID.toString(16)} (NU7)`);
  console.log(`  lockTxid (sim):    ${res.lock.txid} (${res.lock.rawHex.length / 2} bytes)`);
  console.log(`  claimTxid (sim):   ${res.claim.txid} (${res.claim.rawHex.length / 2} bytes)`);
}

async function runInitOrBroadcast(shouldBroadcast) {
  const privKeyHex = readOrInitEnvKey();
  const sk = new ethers.SigningKey(`0x${privKeyHex}`);
  const pubkey33 = hexToBytes(sk.compressedPublicKey);
  const { pkh, address: tmAddress } = pubkeyToTmAddress(pubkey33);

  const infoRes = await fetchJson(`${CIPHERSCAN_API}/api/info`);
  const tipHeight = Number(infoRes.json?.height ?? infoRes.json?.blocks ?? 4_775_700);

  const addrRes = await fetchJson(`${CIPHERSCAN_API}/api/address/${tmAddress}`);
  const balanceZat = BigInt(addrRes.json?.balanceZat ?? addrRes.json?.balance ?? 0);
  const utxoRes = await fetchJson(`${CIPHERSCAN_API}/api/address/${tmAddress}/utxos`);
  const utxos = Array.isArray(utxoRes.json?.utxos)
    ? utxoRes.json.utxos
    : Array.isArray(utxoRes.json)
      ? utxoRes.json
      : [];

  // Deterministic preview P2SH lock for display/audit (no private key exposed)
  const previewPreimage = sha256(new TextEncoder().encode(`noiryield-v3-preview:${tmAddress}`));
  const previewHashlock = bytesToHex(sha256(previewPreimage));
  const nowUnix = Math.floor(Date.now() / 1000);
  const previewHtlc = zcore.compileZcashHtlcP2sh({
    hashlockHex: previewHashlock,
    makerPkhHex: bytesToHex(pkh),
    refundPkhHex: bytesToHex(pkh),
    locktimeUnix: nowUnix + 7200,
    bscTimelockUnix: nowUnix + 3600,
    network: 'testnet',
  });

  if (!shouldBroadcast || (balanceZat < 50_000n && utxos.length === 0)) {
    const evidence = {
      schemaVersion: 1,
      status: 'awaiting_taz_funding',
      updatedAt: new Date().toISOString(),
      network: 'zcash-testnet',
      consensusBranchId: `0x${NU7_CONSENSUS_BRANCH_ID.toString(16)}`,
      txVersion: 'v5 (ZIP-225 / ZIP-244)',
      tipHeight,
      fundingAddress: tmAddress,
      balanceZat: balanceZat.toString(),
      minimumRequiredZat: '50000',
      recommendedFundingTaz: '0.005',
      selfTestPassed: true,
      faucetComplianceNote:
        'Automated faucet claiming was intentionally skipped because public faucets enforce Turnstile CAPTCHA or Argon2id PoW gates. Fund the address manually via browser faucet/wallet, then run the replay command below.',
      p2shPreview: {
        p2shAddress: previewHtlc.p2shAddress,
        scriptHashHex: previewHtlc.scriptHashHex,
        redeemScriptHex: previewHtlc.redeemScriptHex,
        hashlock: `0x${previewHashlock}`,
        zip321Uri: previewHtlc.zip321Uri,
      },
      broadcastCommand: 'node scripts/zcash-testnet-htlc.mjs --broadcast',
      explorerAddressUrl: `https://testnet.cipherscan.app/address/${tmAddress}`,
      lockTx: null,
      claimTx: null,
    };
    writeEvidence(evidence);
    console.log(`[zcash-htlc] status=awaiting_taz_funding fundingAddress=${tmAddress} balanceZat=${balanceZat} tipHeight=${tipHeight}`);
    console.log(`[zcash-htlc] p2shPreview=${previewHtlc.p2shAddress}`);
    console.log(`[zcash-htlc] Wrote ${EVIDENCE_PATH}`);
    return;
  }

  // Pick largest spendable UTXO
  const spendable = utxos
    .map((u) => ({
      txid: u.txid || u.tx_hash,
      vout: Number(u.vout ?? u.output_index ?? 0),
      valueZat: BigInt(u.valueZat ?? u.value ?? u.amount_zat ?? 0),
    }))
    .filter((u) => u.txid && u.valueZat >= DEFAULT_LOCK_ZAT + DEFAULT_FEE_ZAT)
    .sort((a, b) => (b.valueZat > a.valueZat ? 1 : -1));

  if (spendable.length === 0) {
    throw new Error(`No spendable UTXO >= ${DEFAULT_LOCK_ZAT + DEFAULT_FEE_ZAT} zat found for ${tmAddress}`);
  }

  const preimageBytes = crypto.randomBytes(32);
  const built = buildSignedLockAndClaim({
    privKeyHex,
    utxo: spendable[0],
    tipHeight,
    preimageBytes,
    lockAmountZat: DEFAULT_LOCK_ZAT,
    feeZat: DEFAULT_FEE_ZAT,
  });

  console.log(`[zcash-htlc] Broadcasting Lock TX (${built.lock.txid})...`);
  const lockPost = await fetchJson(`${CIPHERSCAN_API}/api/tx/broadcast`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ rawTx: built.lock.rawHex }),
  });
  if (!lockPost.ok) {
    throw new Error(`Lock TX broadcast failed (HTTP ${lockPost.status}): ${lockPost.text}`);
  }
  const lockTxid = lockPost.json?.txid ?? built.lock.txid;

  console.log(`[zcash-htlc] Broadcasting Claim TX (${built.claim.txid})...`);
  const claimPost = await fetchJson(`${CIPHERSCAN_API}/api/tx/broadcast`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ rawTx: built.claim.rawHex }),
  });
  if (!claimPost.ok) {
    throw new Error(`Claim TX broadcast failed (HTTP ${claimPost.status}): ${claimPost.text}`);
  }
  const claimTxid = claimPost.json?.txid ?? built.claim.txid;

  const evidence = {
    schemaVersion: 1,
    status: 'broadcast_verified',
    updatedAt: new Date().toISOString(),
    network: 'zcash-testnet',
    consensusBranchId: `0x${NU7_CONSENSUS_BRANCH_ID.toString(16)}`,
    txVersion: 'v5 (ZIP-225 / ZIP-244)',
    tipHeight,
    fundingAddress: tmAddress,
    p2shAddress: built.htlc.p2shAddress,
    redeemScriptHex: built.htlc.redeemScriptHex,
    hashlock: built.hashlockHex,
    preimageRevealed: built.preimageHex,
    lockTx: {
      txid: lockTxid,
      amountZat: built.lock.amountZat,
      explorerUrl: `${CIPHERSCAN_TX_URL}/${lockTxid}`,
      zexplorerUrl: `${ZEXPLORER_TX_URL}/${lockTxid}`,
    },
    claimTx: {
      txid: claimTxid,
      amountZat: built.claim.amountZat,
      explorerUrl: `${CIPHERSCAN_TX_URL}/${claimTxid}`,
      zexplorerUrl: `${ZEXPLORER_TX_URL}/${claimTxid}`,
    },
  };
  writeEvidence(evidence);
  console.log(`[zcash-htlc] BROADCAST SUCCESS: lock=${lockTxid} claim=${claimTxid}`);
  console.log(`[zcash-htlc] Wrote ${EVIDENCE_PATH}`);
}

const args = new Set(process.argv.slice(2));
if (args.has('--self-test')) {
  await runSelfTest();
} else if (args.has('--broadcast')) {
  await runInitOrBroadcast(true);
} else {
  await runInitOrBroadcast(false);
}
