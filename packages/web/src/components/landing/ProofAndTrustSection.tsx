'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Eye, EyeOff } from 'lucide-react';
import { getVaultConfig } from '@/lib/vault-config';
import { Reveal } from '@/components/ui/primitives';

/* Evidence ledger reading live Chain 97 addresses directly from bscTestnet.json
   via getVaultConfig() so UI never drifts from redeployments. */
const _cfg = getVaultConfig();
export const venus = _cfg.venusVbnb;
export const vault = _cfg.vaultAddress ?? '';
export const adapter = _cfg.adapterAddress ?? '';

export function CopyValue({ value, label }: { value: string; label?: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle');
  return (
    <span className="addr-chip">
      <code>{value}</code>
      <button
        type="button"
        aria-live="polite"
        aria-label={label ? `Copy ${label}` : `Copy ${value}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setStatus('copied');
          } catch {
            setStatus('manual');
          }
          window.setTimeout(() => setStatus('idle'), 2000);
        }}
      >
        {status === 'copied' ? (
          <>
            <Check size={14} aria-hidden="true" /> Copied
          </>
        ) : status === 'manual' ? (
          'Select text to copy'
        ) : (
          <>
            <Copy size={14} aria-hidden="true" /> Copy
          </>
        )}
      </button>
    </span>
  );
}

const cards = [
  {
    span: 7,
    num: '01 · Live V3.3 deployment, Chain 97',
    title: 'Deployed, source-verified, and red-team hardened',
    body: 'NoirYield V3.3: active vBNB vault (V3.2, Astra BNB-2612-013 GO) plus stablecoin vault (currently empty on Chain 97, demo token + mock Venus; real Venus vUSDC/vUSDT fork-proven at block #141692353). Sourcify v2 reports 6/6 + 4/4 exact_match, 124/124 tests (54/24/13/33), and the zero-key live audit passes every check:',
    extra: 'vault' as const,
    link: { href: '/proof', text: 'Open the full Proof Ledger (/proof)' },
  },
  {
    span: 5,
    num: '02 · Adversarial Attack Lab',
    title: 'Try to break it, in your browser',
    body: 'Change the recipient, replay a spent note, or present a ghost leaf. The controls check proof binding, nullifier reuse and membership, with real Groth16 proofs.',
    link: { href: '/app?tab=attack', text: 'Open the Attack Lab' },
  },
  {
    span: 5,
    num: '03 · Formal Circuit Audit',
    title: '5,664 + 1,240 constraints, 24 adversarial tests',
    body: 'Line-by-line constraint audit of NoirYieldSpend, NoirYieldAudit, and DualMux Merkle proofs, backed by 24/24 witness and public-signal mutation tests.',
    link: { href: '/proof#circuits', text: 'Inspect circuit audit & test matrix' },
  },
  {
    span: 7,
    num: '04 · Zero-key audit CLI',
    title: 'Replay live Chain 97 & Mainnet leakage checks',
    body: 'Zero private keys required. One command replays the live Chain 97 checks (including 50 bps relayer fee & active organic yield note), and another replays the BSC Mainnet leakage scan:',
    extra: 'cli' as const,
    link: { href: '/docs#quickstart', text: 'Verification guide' },
  },
];

const privateItems = [
  'Spend secret and note salt: the keys that move money',
  'Merkle path: which leaf in the tree is yours',
  'Change-note secrets after a partial harvest',
  'Your shielded Zcash address and viewing key, unless you disclose them',
];
const publicItems = [
  'Vault total, Venus pool size and live APY',
  'Commitments, roots and nullifiers (hashes, not identities)',
  'Withdrawn shares, recipient and relayer addresses',
  'Timing and amounts of each transaction',
];

export function ProofAndTrustSection() {
  return (
    <section id="security" className="chapter folio" aria-labelledby="proof-title">
      <div className="section-head">
        <p className="kicker">04 / Evidence ledger</p>
        <h2 id="proof-title">Proof, not promises</h2>
        <p className="section-lede">
          Every claim below links to something you can check: a contract address, a test command,
          or an attack you can run yourself.
        </p>
      </div>

      <div className="proof-grid2">
        {cards.map((c, i) => (
          <Reveal as="article" key={c.num} delay={i * 60} className="proof-card ny-lift" style={{ gridColumn: `span ${c.span}` }}>
              <p className="num">{c.num}</p>
              <h3>{c.title}</h3>
              <p>{c.body}</p>
              {c.extra === 'vault' && <CopyValue value={vault} label="vault address" />}
              {c.extra === 'cli' && <CopyValue value="pnpm verify:live" label="verification command" />}
              <p>
                {c.link.href.startsWith('http') ? (
                  <a href={c.link.href} target="_blank" rel="noreferrer">
                    {c.link.text}
                  </a>
                ) : (
                  <Link href={c.link.href}>{c.link.text}</Link>
                )}
              </p>
          </Reveal>
        ))}
      </div>

      <h2 style={{ marginTop: '3.5rem' }}>Security and trust boundary</h2>
      <p className="section-lede">
        Privacy here has a precise shape. This is exactly what stays hidden and what does not.
      </p>
      <div className="boundary-grid">
        <Reveal className="boundary-card" delay={0}>
          <div data-zone="private">
            <h3>
              <EyeOff size={18} aria-hidden="true" /> Never leaves your browser · 0B sent
            </h3>
            <ul>
              {privateItems.map((t) => (
                <li key={t}>
                  <Check size={15} aria-hidden="true" /> <span>{t}</span>
                </li>
              ))}
            </ul>
            <p style={{ color: '#adb6c7', marginTop: '1rem', lineHeight: 1.65 }}>
              A viewing-key disclosure is optional and read-only: it cannot authorize a spend.
            </p>
          </div>
        </Reveal>
        <Reveal className="boundary-card" delay={70}>
          <div data-zone="public">
            <h3>
              <Eye size={18} aria-hidden="true" /> Public on BSC Testnet
            </h3>
            <ul>
              {publicItems.map((t) => (
                <li key={t}>
                  <Check size={15} aria-hidden="true" /> <span>{t}</span>
                </li>
              ))}
            </ul>
            <p style={{ color: '#adb6c7', marginTop: '1rem', lineHeight: 1.65 }}>
              Timing and amounts are observable. A private note hides ownership, not the whole
              transaction.
            </p>
          </div>
        </Reveal>
      </div>
      <p className="hero-hint" style={{ marginTop: '1.4rem', maxWidth: '68ch', lineHeight: 1.65 }}>
        1Click quotes mainnet routes; the demo settles tBNB on Chain 97, not ZEC on mainnet. The
        PSE ppot_0080_14.ptau transcript underlies setup; Phase 2 uses a single-contributor
        beacon. Mainnet requires an MPC ceremony and an external audit.
      </p>
    </section>
  );
}
