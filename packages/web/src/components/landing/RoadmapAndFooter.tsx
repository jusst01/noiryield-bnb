import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import { Reveal } from '@/components/ui/primitives';

const usecases = [
  {
    span: 7,
    who: 'Shielded ZEC holders',
    title: 'Earn on savings nobody can trace',
    body: 'Your ZEC has been sitting private and idle. Route it into a Venus-backed vault and harvest only the interest to a fresh wallet. Your deposit stays hidden and compounding.',
    cta: { href: '/app?tab=vault&demo=1', text: 'Try the 60s live flow' },
  },
  {
    span: 5,
    who: 'DAOs and treasuries',
    title: 'Show the auditor, not the world',
    body: 'Disclose one position to a tax auditor with a viewing-key proof and zero-secret CSV ledger. They verify yield without learning about your other notes.',
    cta: { href: '/app?tab=audit', text: 'See viewing-key audit' },
  },
  {
    span: 5,
    who: 'BNB Chain DeFi users',
    title: 'Harvest part, keep the rest earning',
    body: 'Take 30% of a position today and leave a private change-note for the other 70%. No full exit, no public redemption, no restarting compounding.',
    cta: { href: '/app?tab=vault', text: 'Open the vault studio' },
  },
  {
    span: 7,
    who: 'Builders and judges',
    title: 'Verify everything without a key',
    body: 'Sourcify exact_match across 13/13 Chain 56 Mainnet contracts + 6/6 & 4/4 Chain 97, 154/154 automated tests, 6 live Attack Lab controls, /verify Chain 56/97 receipt checker, and verify:live 33/33.',
    cta: { href: '/proof', text: 'Open Proof Ledger' },
  },
];

const phases = [
  {
    name: 'Shipped on Mainnet Micro-Beta & Testnet',
    body: 'All 4 BSC Mainnet stablecoin vaults (vUSDC, vhUSDC, vUSDT, vhUSDT — 13/13 Sourcify exact_match) + Chain 97 vBNB & dUSDC sandboxes (6/6 + 4/4), Astra GO (0C/0H/0M/0L), 4/4 Mainnet fork proofs, 154/154 tests.',
    done: true,
    tag: 'Live now',
  },
  {
    name: 'Mainnet MPC ceremony and external audit',
    body: 'Replace the single-contributor Phase-2 beacon with a multi-party ceremony and commission independent external review before accepting institutional mainnet TVL.',
    done: false,
    tag: 'Planned',
  },
  {
    name: 'Multi-venue yield and deeper note tree',
    body: 'Expand beyond Venus Core Pool to Lista slisBNB and additional BNB Chain money markets, and scale beyond the depth-12 tree (4,096 notes per epoch).',
    done: false,
    tag: 'Planned',
  },
  {
    name: 'Institutional viewing-key SDK',
    body: 'Package scoped disclosure for treasury reporting: scheduled auditor proofs, exportable receipts, and policy controls over what a viewing key reveals.',
    done: false,
    tag: 'Planned',
  },
];

export function RoadmapAndFooter() {
  return (
    <>
      <section className="chapter folio" id="roadmap" aria-labelledby="usecase-title">
        <div className="section-head">
          <h2 id="usecase-title">Who uses NoirYield?</h2>
          <p className="section-lede">
            Four concrete jobs, each one clickable into the live studio. No account, no wallet
            needed for the demo path.
          </p>
        </div>
        <div className="usecase-grid">
          {usecases.map((u, i) => (
            <Reveal
              as="article"
              key={u.who}
              delay={i * 60}
              className="usecase ny-lift"
              style={{ gridColumn: `span ${u.span}` }}
            >
              <p className="who">{u.who}</p>
              <h3>{u.title}</h3>
              <p>{u.body}</p>
              <p style={{ marginTop: '1rem', marginBottom: 0 }}>
                <Link href={u.cta.href} className="vault-text-link">
                  {u.cta.text} <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </p>
            </Reveal>
          ))}
        </div>

        <h2 style={{ marginTop: '4rem' }}>Roadmap</h2>
        <div className="roadmap-rail">
          {phases.map((p, i) => (
            <Reveal key={p.name} delay={i * 60} className="phase-row">
              <div data-done={p.done} style={{ display: 'contents' }}>
                <span className="phase-dot" aria-hidden="true">
                  {p.done && <Check size={11} strokeWidth={3} color="var(--accent-primary)" />}
                </span>
                <div>
                  <h3 style={{ margin: '0 0 .35rem' }}>
                    Phase {i + 1}: {p.name}
                  </h3>
                  <p>{p.body}</p>
                </div>
                <span className={`ny-badge ${p.done ? 'ny-badge-verified' : 'ny-badge-neutral'}`}>
                  {p.tag}
                </span>
              </div>
            </Reveal>
          ))}
        </div>

        <aside className="closing-cta-card">
          <h2 style={{ marginTop: 0 }}>Follow one note, start to finish.</h2>
          <p className="section-lede">
            Sixty seconds, testnet money, no wallet. Deposit privately, earn in Venus, harvest
            30%, exit to a fresh wallet, then audit it with a viewing key.
          </p>
          <div className="actions">
            <Link className="launch pressable" href="/app?tab=vault&demo=1">
              Try the 60s live flow <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link className="btn-outline pressable" href="/docs">
              Read the whitepaper
            </Link>
          </div>
        </aside>
      </section>

      <footer className="site-footer">
        <div className="folio">
          <div className="footer-grid">
            <div>
              <p className="wordmark">
                <span className="wordmark-mark" aria-hidden="true" />
                NoirYield<span className="wordmark-dot">.</span>
              </p>
              <p className="footer-copy">
                Private positions, public yield. Shielded ZEC earning real Venus Core Pool
                interest on BNB Chain.
              </p>
            </div>
            <nav aria-label="Product">
              <h3>Product</h3>
              <Link href="/">Overview</Link>
              <Link href="/#vaults">Vaults</Link>
              <Link href="/#how-it-works">How it works</Link>
              <Link href="/app">Open App</Link>
            </nav>
            <nav aria-label="Studio">
              <h3>Studio</h3>
              <Link href="/app?tab=vault">Deposit &amp; Earn</Link>
              <Link href="/app?tab=bridge">Bridge ZEC ↔ BNB</Link>
              <Link href="/app?tab=audit">Audit Proof</Link>
              <Link href="/app?tab=attack">Security Lab</Link>
            </nav>
            <nav aria-label="Evidence">
              <h3>Evidence</h3>
              <Link href="/proof">Proof Ledger</Link>
              <Link href="/verify">Verify Receipt</Link>
              <Link href="/docs">Whitepaper</Link>
              <a
                href="https://testnet.bscscan.com/address/0xe2b691930A35b048123Bd388e26ced1341738F8D"
                target="_blank"
                rel="noreferrer"
              >
                Vault on BscScan
              </a>
              <a href="https://github.com/jusst01/noiryield-bnb" target="_blank" rel="noreferrer">
                Source on GitHub
              </a>
            </nav>
          </div>
          <div className="footer-note">
            <span>NoirYield · Shielded Labs x NoirWallet track · MIT License</span>
            <span>Micro-Beta on BSC Mainnet (4 stablecoin vaults, single-contributor Phase-2 beacon pending MPC) + Chain 97 Testnet demo. No token offering.</span>
          </div>
        </div>
      </footer>
    </>
  );
}
