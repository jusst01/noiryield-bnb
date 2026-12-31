import Link from 'next/link';
import { ArrowRight, ExternalLink } from 'lucide-react';

interface FlowStep {
  title: string;
  detail: string;
  accent?: boolean;
}

interface MenuFlowSpec {
  id: string;
  title: string;
  who: string;
  href: string;
  cta: string;
  steps: FlowStep[];
  result: string;
}

const MENU_FLOWS: MenuFlowSpec[] = [
  {
    id: 'flow-earn-deposit',
    title: 'Earn (Mainnet) — Deposit Shielded ZEC',
    who: 'No BSC wallet or BNB gas needed',
    href: '/app?tab=vault',
    cta: 'Open Earn',
    steps: [
      { title: '1 · Sign in', detail: 'NoirWallet 0-gas key derivation' },
      { title: '2 · Pick Vault', detail: 'vhUSDT, vUSDT, vhUSDC or vUSDC' },
      { title: '3 · Pay ZEC', detail: '1Click → Ownerless CREATE2 box', accent: true },
      { title: '4 · Auto-Sweep', detail: 'Keeper deposits 100% into Venus' },
    ],
    result: 'Private Poseidon note saved automatically — earning live Venus APY with 0 personal EVM wallet exposed.',
  },
  {
    id: 'flow-earn-withdraw',
    title: 'Earn (Mainnet) — Partial Harvest or Full Exit',
    who: 'Zero gas — 50 bps relayer fee from payout',
    href: '/app?tab=vault',
    cta: 'Open Withdraw',
    steps: [
      { title: '1 · Pick Note', detail: 'Auto-recovered via NoirWallet or .json' },
      { title: '2 · Set Portion', detail: '30% / 50% harvest or 100% exit' },
      { title: '3 · Groth16 Prove', detail: 'In-browser (~2.9s), 0B secret sent', accent: true },
      { title: '4 · Gasless Relay', detail: 'Back to ZEC (1Click) or fresh 0x' },
    ],
    result: 'Unlinked on-chain exit via nullifierHash; partial harvest atomically keeps principal compounding.',
  },
  {
    id: 'flow-audit',
    title: 'Audit & TX Check — Selective Disclosure',
    who: 'Works with 0 balance (1-Click Demo built in)',
    href: '/app?tab=audit',
    cta: 'Open Audit Proof',
    steps: [
      { title: '1 · Note / Demo', detail: 'Use active note or 1-Click Demo' },
      { title: '2 · Audit Proof', detail: 'NoirYieldAudit (1,240 constraints)', accent: true },
      { title: '3 · Check Result', detail: '5 public signals vs redacted secret' },
      { title: '4 · Verify / CSV', detail: 'On-chain verify or tax export' },
    ],
    result: 'Proves clean deposit provenance for tax or AML desks without disclosing spendSecret.',
  },
  {
    id: 'flow-security',
    title: 'Security Lab — Live Adversarial Controls',
    who: 'No wallet or funds needed',
    href: '/app?tab=attack',
    cta: 'Open Security Lab',
    steps: [
      { title: '1 · Pick Vector', detail: 'Double-spend, hijack, fake root…' },
      { title: '2 · Trigger Test', detail: 'Sends tampered proof or extData', accent: true },
      { title: '3 · On-Chain Check', detail: 'ecPairing (0x08) / contract guard' },
      { title: '4 · Refusal Proof', detail: '6/6 attacks deterministically blocked' },
    ],
    result: 'Independent verification that every privacy and solvency invariant rejects tampering.',
  },
  {
    id: 'flow-sandbox',
    title: '60s Sandbox (Chain 97 Testnet)',
    who: 'Built for judges with zero wallet',
    href: '/app?tab=vault&pool=bnb&demo=1',
    cta: 'Run 60s Sandbox',
    steps: [
      { title: '1 · Click Start', detail: 'Sponsor Relayer covers gas' },
      { title: '2 · Deposit', detail: 'Standard 0.001 tBNB ticket' },
      { title: '3 · Yield + Harvest', detail: '30% partial harvest (exitMode=1)', accent: true },
      { title: '4 · Full Exit', detail: 'Change-note drained cleanly' },
    ],
    result: 'Complete end-to-end Groth16 lifecycle on live BSC Testnet Venus vBNB in under 60 seconds.',
  },
];

const GALLERY_ITEMS = [
  {
    src: '/images/mainnet-e2e/01-noirwallet-shielded-send.jpg',
    alt: 'NoirWallet submitting 0.008008 shielded ZEC to 1Click deposit address',
    caption: '1 · Shielded ZEC sent from NoirWallet Orchard (0 transparent inputs)',
    href: 'https://blockchair.com/zcash/transaction/93b131ab2dcad8906a1ca7a7885506e882ec62154761ce82d709b03df748078b',
    linkLabel: 'Blockchair 93b131…',
  },
  {
    src: '/images/mainnet-e2e/02-1click-settled-keeper-sweep.jpg',
    alt: '1Click settled 7.9344 USDC into ownerless CREATE2 contract and Keeper auto-sweep running',
    caption: '2 · 1Click settled 7.9344 USDC → ownerless CREATE2 box → Keeper sweep',
    href: 'https://bscscan.com/tx/0x8af4378e0804d339a1fc2815f13fd171030467e55b519830a2256f2102853929',
    linkLabel: 'BscScan 0x8af4…',
  },
  {
    src: '/images/mainnet-e2e/03-groth16-gasless-exit-confirmed.jpg',
    alt: 'Full private Groth16 gasless exit confirmed in 2,914 ms on BSC Mainnet',
    caption: '3 · Groth16 gasless exit confirmed (2,914ms browser prove, 50 bps fee)',
    href: 'https://bscscan.com/tx/0x91f479d4e06d3d61ea9453a1c572bd31b1eb7b014125f320d2ac8e386829e6d6',
    linkLabel: 'BscScan 0x91f4…',
  },
  {
    src: '/images/mainnet-e2e/04-noirwallet-zec-returned.jpg',
    alt: 'ZEC returned to NoirWallet ready to re-shield into Orchard',
    caption: '4 · 0.00727671 ZEC returned to NoirWallet (ready for 1-click Shield)',
    href: 'https://blockchair.com/zcash/transaction/62863999e33d6c4156e1e36aade56e8c002608ff1e94f19814489c2eca988ed9',
    linkLabel: 'Blockchair 628639…',
  },
];

function FlowSvg({ steps }: { steps: FlowStep[] }) {
  const boxW = 172;
  const gap = 24;
  const totalW = steps.length * boxW + (steps.length - 1) * gap + 12;
  return (
    <svg
      viewBox={`0 0 ${totalW} 76`}
      role="img"
      aria-label={steps.map((s) => `${s.title}: ${s.detail}`).join(' then ')}
      style={{ width: '100%', height: 'auto', display: 'block', marginTop: '0.65rem' }}
    >
      <defs>
        <marker id="ny-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 8 5 L 0 9 z" fill="currentColor" opacity="0.65" />
        </marker>
      </defs>
      {steps.map((step, i) => {
        const x = 6 + i * (boxW + gap);
        return (
          <g key={step.title}>
            <rect
              x={x}
              y={8}
              width={boxW}
              height={60}
              rx={10}
              fill="var(--bg-surface)"
              stroke={step.accent ? 'var(--accent-primary)' : 'var(--border-strong)'}
              strokeWidth={step.accent ? 1.6 : 1}
            />
            <text
              x={x + 12}
              y={31}
              fill={step.accent ? 'var(--accent-primary)' : 'var(--text-primary)'}
              fontSize="12"
              fontWeight="600"
              fontFamily="var(--font-sans, system-ui, sans-serif)"
            >
              {step.title}
            </text>
            <text
              x={x + 12}
              y={50}
              fill="var(--text-secondary)"
              fontSize="10.2"
              fontFamily="var(--font-sans, system-ui, sans-serif)"
            >
              {step.detail}
            </text>
            {i < steps.length - 1 && (
              <line
                x1={x + boxW + 2}
                y1={38}
                x2={x + boxW + gap - 4}
                y2={38}
                stroke="var(--text-muted)"
                strokeWidth="1.4"
                markerEnd="url(#ny-arrow)"
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function UserFlowGuide() {
  return (
    <div style={{ display: 'grid', gap: '1.25rem', marginTop: '0.75rem' }}>
      <p style={{ margin: 0, maxWidth: '68ch' }}>
        Follow the visual flow for each menu in <strong>NoirYield Studio</strong>. Every diagram
        shows what happens step by step, what requires a wallet (almost nothing), and what stays
        private inside your browser.
      </p>

      <div style={{ display: 'grid', gap: '0.9rem' }}>
        {MENU_FLOWS.map((flow) => (
          <article key={flow.id} className="doc-card" style={{ padding: '1rem 1.15rem' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '0.98rem' }}>{flow.title}</h3>
                <p style={{ margin: '0.15rem 0 0', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  {flow.who}
                </p>
              </div>
              <Link
                href={flow.href}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.82rem', fontWeight: 600 }}
              >
                <span>{flow.cta}</span>
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>
            <FlowSvg steps={flow.steps} />
            <p style={{ margin: '0.55rem 0 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
              <strong>Result:</strong> {flow.result}
            </p>
          </article>
        ))}
      </div>

      <div style={{ marginTop: '0.5rem' }}>
        <h3 style={{ marginBottom: '0.35rem' }}>Live Mainnet Walkthrough (Redacted Proof Gallery · 31 Dec 2026)</h3>
        <p style={{ margin: '0 0 0.85rem', fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
          Actual screens from our verified BSC Mainnet × Zcash Mainnet cycle through{' '}
          <code>vhUSDC Hub</code>. Personal return addresses, browser bars, and wallet avatars are
          redacted.
        </p>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            gap: '0.9rem',
          }}
        >
          {GALLERY_ITEMS.map((item) => (
            <figure
              key={item.src}
              className="doc-card"
              style={{ margin: 0, padding: '0.7rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}
            >
              <img
                src={item.src}
                alt={item.alt}
                style={{
                  width: '100%',
                  height: '180px',
                  objectFit: 'cover',
                  objectPosition: 'center top',
                  borderRadius: '8px',
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-inset)',
                }}
              />
              <figcaption style={{ fontSize: '0.8rem', lineHeight: 1.45, color: 'var(--text-secondary)' }}>
                <span style={{ display: 'block', color: 'var(--text-primary)', fontWeight: 500 }}>
                  {item.caption}
                </span>
                <a
                  href={item.href}
                  target="_blank"
                  rel="noreferrer"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', marginTop: '0.2rem', fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}
                >
                  <span>{item.linkLabel}</span>
                  <ExternalLink size={11} aria-hidden="true" />
                </a>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </div>
  );
}
