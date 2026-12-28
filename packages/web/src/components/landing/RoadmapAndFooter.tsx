import Link from 'next/link';
import { Check } from 'lucide-react';
import { Reveal } from '@/components/ui/primitives';

/* Adoption + roadmap + footer. Use cases first (who this is for, in plain
   words), then a vertical timeline roadmap, then a real footer. */
const usecases = [
  {
    span: 7,
    who: 'Shielded ZEC holders',
    title: 'Earn on savings nobody can trace',
    body: 'Your ZEC has been sitting private and idle. Deposit it into the vault, let Venus pay lending interest, and harvest only the yield to a fresh wallet. The exit never points back at the deposit, and your principal keeps compounding while you take the fruit.',
    cta: { href: '/app?tab=vault&demo=1', text: 'Try the 60 second flow' },
  },
  {
    span: 5,
    who: 'DAOs and treasuries',
    title: 'Show the auditor, not the world',
    body: 'Disclose one position to a tax auditor with a viewing-key proof. They verify deposit, harvest and realized yield. They cannot spend, and they learn nothing about your other notes.',
    cta: { href: '/app?tab=audit', text: 'See the viewing-key audit' },
  },
  {
    span: 5,
    who: 'BNB Chain DeFi users',
    title: 'Harvest part, keep the rest earning',
    body: 'Take 30% of a position today and leave a private change-note for the other 70%. No full exit, no public redemption, no restarting your compounding from zero.',
    cta: { href: '/app?tab=vault', text: 'Open the vault studio' },
  },
  {
    span: 7,
    who: 'Builders and judges',
    title: 'Verify everything without a key',
    body: 'Contracts are source-verified on Sourcify (6/6 + 4/4 exact_match), the Attack Lab runs real negative controls in your browser, and one command replays 33 live checks against Chain 97. Nothing here asks for trust first.',
    cta: { href: '/docs#deployment', text: 'Read the deployment evidence' },
  },
];

const phases = [
  {
    name: 'Shipped on testnet',
    body: 'Vault and Venus adapter live on BSC Testnet Chain 97, in-browser Groth16 proofs, 1-click judge flow, Sourcify 6/6 exact_match, verify:live 29/29.',
    done: true,
    tag: 'Live now',
  },
  {
    name: 'Mainnet MPC ceremony and external audit',
    body: 'Replace the single-contributor Phase-2 beacon with a multi-party ceremony and commission independent review of contracts and circuits before any mainnet funds.',
    done: false,
    tag: 'Planned',
  },
  {
    name: 'Multi-venue yield and a deeper note tree',
    body: 'Expand beyond Venus vBNB to more BNB Chain money markets, and grow capacity past the current depth-12 tree of 4,096 notes.',
    done: false,
    tag: 'Planned',
  },
  {
    name: 'Institutional viewing-key SDK',
    body: 'Package scoped disclosure for treasury reporting: scheduled auditor proofs, exportable receipts, and policy controls over what a viewing key can reveal.',
    done: false,
    tag: 'Planned',
  },
];

export function RoadmapAndFooter() {
  return (
    <>
      <section className="chapter folio" id="roadmap" aria-labelledby="usecase-title">
        <div className="section-head">
          <p className="kicker">05 / Who it serves</p>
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
              <p style={{ marginTop: '1rem' }}>
                <Link href={u.cta.href} style={{ fontWeight: 600 }}>
                  {u.cta.text}
                </Link>
              </p>
            </Reveal>
          ))}
        </div>

        <h2 style={{ marginTop: '4rem' }}>Roadmap</h2>
        <div className="roadmap-rail">
          {phases.map((p, i) => (
            <Reveal key={p.name} delay={i * 60} className="phase-row" >
              <div data-done={p.done} style={{ display: 'contents' }}>
                <span className="phase-dot" aria-hidden="true">
                  {p.done && <Check size={11} strokeWidth={3} color="#34d399" />}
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

        <aside
          className="ny-beam"
          style={{
            marginTop: '3.5rem',
            padding: '2rem',
            border: '1px solid var(--border-default)',
            borderRadius: 'var(--radius-xl)',
            background: '#11151e',
          }}
        >
          <h2 style={{ marginTop: 0 }}>Follow one note, start to finish.</h2>
          <p className="section-lede">
            Sixty seconds, testnet money, no wallet. Deposit privately, earn in Venus, harvest
            30%, exit to a fresh wallet, then audit it with a viewing key.
          </p>
          <div className="actions">
            <Link className="launch pressable" href="/app?tab=vault&demo=1">
              Try the live 60s flow
            </Link>
            <Link href="/docs">Read the whitepaper</Link>
          </div>
        </aside>
      </section>

      <footer className="site-footer">
        <div className="folio">
          <div className="footer-grid">
            <div>
              <p className="wordmark">
                NoirYield<span>.</span>
              </p>
              <p style={{ color: '#adb6c7', lineHeight: 1.65, maxWidth: '34ch', marginTop: '.6rem' }}>
                Private positions, public yield. Shielded ZEC earning real Venus vBNB interest on
                BNB Chain.
              </p>
            </div>
            <nav aria-label="Product">
              <h3>Product</h3>
              <Link href="/">Overview</Link>
              <Link href="/#how-it-works">How it works</Link>
              <Link href="/#compare">Compare</Link>
              <Link href="/app">Launch studio</Link>
            </nav>
            <nav aria-label="Studio">
              <h3>Studio</h3>
              <Link href="/app?tab=vault">Shielded Vault</Link>
              <Link href="/app?tab=bridge">Bridge and Script Desk</Link>
              <Link href="/app?tab=audit">Viewing-Key Audit</Link>
              <Link href="/app?tab=attack">Attack Lab</Link>
            </nav>
            <nav aria-label="Evidence">
              <h3>Evidence</h3>
              <Link href="/docs">Whitepaper</Link>
              <Link href="/docs#deployment">Deployment</Link>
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
            <span>Testnet-only demo. No mainnet vault, no token offering. Do not use with real funds.</span>
          </div>
        </div>
      </footer>
    </>
  );
}
