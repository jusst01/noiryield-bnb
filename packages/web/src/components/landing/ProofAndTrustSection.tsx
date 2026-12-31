'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Eye, EyeOff } from 'lucide-react';
import { getVaultConfig } from '@/lib/vault-config';
import { Reveal } from '@/components/ui/primitives';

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
    num: 'Live V4 Micro-Beta · Chain 56 + 97',
    title: 'Deployed, source-verified, and red-team hardened',
    body: 'Four live BSC Mainnet stablecoin vaults (vUSDC, vhUSDC ERC-4626, vUSDT, vhUSDT ERC-4626 — 13/13 Sourcify v2 exact_match) plus Chain 97 vBNB 60s demo (6/6 + 4/4 exact_match, 6/6 Attack Lab controls), 4/4 fork-verified Venus markets, 6-TX live Mainnet Zero-EOA E2E (0x91f4… / 628639…), and live fail-safe refundExpired (0x747a…). 158/158 tests (70/24/13/51).',
    extra: 'vault' as const,
    link: { href: '/proof', text: 'Open the full Proof Ledger (/proof)' },
  },
  {
    span: 5,
    num: 'Adversarial Attack Lab',
    title: 'Try to break it, in your browser',
    body: 'Change the recipient, replay a spent note, or present a ghost leaf. Six live negative controls check proof binding, nullifier reuse, and escrow isolation.',
    link: { href: '/app?tab=attack', text: 'Open the Attack Lab' },
  },
  {
    span: 5,
    num: 'Independent receipt consumer',
    title: 'Verify any receipt on Chain 56 or 97',
    body: 'Paste a NoirYield deposit, Zap sweep, or harvest TX hash into /verify to recompute the Poseidon Merkle root and decode receipt events straight from public RPC.',
    link: { href: '/verify', text: 'Open Receipt Verifier (/verify)' },
  },
  {
    span: 7,
    num: 'Zero-key audit CLI',
    title: 'Replay live Chain 97 & Mainnet leakage checks',
    body: 'Zero private keys required. One command replays all 33 live checks against BSC Testnet (including 50 bps relayer fee & active organic yield note).',
    extra: 'cli' as const,
    link: { href: '/docs#quickstart', text: 'Read verification guide' },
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
        <h2 id="proof-title">Proof, not promises</h2>
        <p className="section-lede">
          Every claim below links to something you can verify independently: a contract address, a
          test command, or an attack you can run yourself.
        </p>
      </div>

      <div className="proof-grid2">
        {cards.map((c, i) => (
          <Reveal
            as="article"
            key={c.num}
            delay={i * 60}
            className="proof-card ny-lift"
            style={{ gridColumn: `span ${c.span}` }}
          >
            <p className="num">{c.num}</p>
            <h3>{c.title}</h3>
            <p>{c.body}</p>
            {c.extra === 'vault' && <CopyValue value={vault} label="vault address" />}
            {c.extra === 'cli' && <CopyValue value="pnpm verify:live" label="verification command" />}
            <p style={{ marginBottom: 0 }}>
              <Link href={c.link.href} className="vault-text-link">
                {c.link.text}
              </Link>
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
            <p className="boundary-note">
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
            <p className="boundary-note">
              Timing and amounts are observable. A private note hides ownership, not the whole
              transaction.
            </p>
          </div>
        </Reveal>
      </div>
      <p className="hero-hint" style={{ marginTop: '1.4rem', maxWidth: '68ch', lineHeight: 1.65 }}>
        1Click quotes and live deposits target mainnet routes; the vault demo settles tBNB on
        Chain 97. The PSE ppot_0080_14.ptau transcript underlies setup; Phase 2 uses a
        single-contributor beacon pending mainnet MPC ceremony.
      </p>
    </section>
  );
}
