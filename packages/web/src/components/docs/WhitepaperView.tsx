import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, ChevronDown, Eye, EyeOff } from 'lucide-react';
import { getVaultConfig } from '@/lib/vault-config';
import { CopyValue } from '@/components/landing/ProofAndTrustSection';
import { DocsToc, LiveApyStat } from './DocsChrome';
import { UserFlowGuide } from './UserFlowGuide';

/* Whitepaper, visual edition (21 Dec revamp).
   Source of truth stays README.md + docs/ARCHITECTURE.md, rendered at build
   time. What changed: the raw Mermaid block is now a real diagram, walls of
   text are broken into cards, tables, bars and accordions, the TOC tracks
   reading position, and the APY is the same live value as the homepage.
   Technical content and the honest security disclosure are not removed or
   softened; long passages stay readable in place or one tap away. */

const chapters = [
  ['user-guide', 'Step-by-step guide'],
  ['purpose', 'Why NoirYield'],
  ['overview', 'Protocol flow'],
  ['key-hierarchy', 'Key hierarchy'],
  ['circuits', 'Circuit signals'],
  ['venus-adapter', 'Venus adapter'],
  ['zcash-rails', 'Zcash rails'],
  ['relayer', 'Relayer'],
  ['benchmarks', 'Measured evidence'],
  ['deployment', 'Deployment'],
  ['privacy-boundary', 'Privacy boundary'],
  ['quickstart', 'Quickstart'],
  ['roadmap', 'Roadmap V2 & sustainability'],
] as const;

function inline(s: string): ReactNode[] {
  return s
    .split(/(`[^`]+`|\*\*.+?\*\*|\[[^\]]+\]\([^)]+\))/g)
    .filter(Boolean)
    .map((x, i) => {
      if (x.startsWith('`')) return <code key={i}>{x.slice(1, -1)}</code>;
      if (x.startsWith('**')) return <strong key={i}>{inline(x.slice(2, -2))}</strong>;
      if (x.startsWith('[') && x.includes('](')) {
        const label = x.slice(1, x.indexOf(']('));
        const href = x.slice(x.indexOf('](') + 2, -1);
        const internal = href.startsWith('./docs/ARCHITECTURE') || href.startsWith('docs/');
        return internal ? (
          <a key={i} href="#key-hierarchy">
            {label}
          </a>
        ) : (
          <a key={i} href={href} target="_blank" rel="noreferrer">
            {label}
          </a>
        );
      }
      return x;
    });
}

/** Markdown body renderer: headings, lists, tables, code, quotes. Mermaid
 *  fences are skipped here because the chapter renders a real diagram. */
function body(text = ''): ReactNode[] {
  const lines = text.trim().split('\n');
  const out: ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    const l = raw.trim();
    const k = i;
    if (!l || l === '---') continue;
    if (l.startsWith('```')) {
      const lang = l.slice(3).trim();
      const buf: string[] = [];
      while (++i < lines.length) {
        const line = lines[i];
        if (line === undefined || line.startsWith('```')) break;
        buf.push(line);
      }
      if (lang === 'mermaid') continue;
      out.push(
        <pre key={k}>
          <code>{buf.join('\n')}</code>
        </pre>,
      );
      continue;
    }
    if (l.startsWith('|')) {
      const rows: string[][] = [];
      let row: string | undefined = l;
      while (row?.startsWith('|')) {
        if (!/^\|[-: |]+$/.test(row)) rows.push(row.slice(1, -1).split('|').map((s) => s.trim()));
        row = lines[++i];
      }
      i--;
      const [head, ...rest] = rows;
      if (!head) continue;
      out.push(
        <div className="doc-table" key={k} tabIndex={0} role="region" aria-label="Data table">
          <table>
            <thead>
              <tr>
                {head.map((v, n) => (
                  <th key={n} scope="col">
                    {inline(v)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rest.map((r, n) => (
                <tr key={n}>
                  {r.map((v, j) => (
                    <td key={j}>{inline(v)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^[-*] /.test(l) || /^\d+\. /.test(l)) {
      const ordered = /^\d+\. /.test(l);
      const items: string[] = [];
      let cur: string | undefined = l;
      while (cur && (/^[-*] /.test(cur) || /^\d+\. /.test(cur))) {
        items.push(cur.replace(/^[-*] /, '').replace(/^\d+\. /, ''));
        cur = lines[++i]?.trim();
        // continuation lines belong to the same item
        while (cur && !/^[-*] /.test(cur) && !/^\d+\. /.test(cur) && !cur.startsWith('#') && !cur.startsWith('|') && !cur.startsWith('```')) {
          items[items.length - 1] += ` ${cur}`;
          cur = lines[++i]?.trim();
        }
      }
      i--;
      const List = ordered ? 'ol' : 'ul';
      out.push(
        <List key={k} style={{ paddingLeft: '1.4rem', display: 'grid', gap: '.55rem', margin: '1rem 0', maxWidth: '68ch', lineHeight: 1.65 }}>
          {items.map((item, n) => (
            <li key={n}>{inline(item)}</li>
          ))}
        </List>,
      );
      continue;
    }
    if (l.startsWith('### ')) out.push(<h3 key={k}>{inline(l.slice(4))}</h3>);
    else if (l.startsWith('## ')) out.push(<h3 key={k}>{inline(l.slice(3))}</h3>);
    else if (l.startsWith('# ')) out.push(<h3 key={k}>{inline(l.slice(2))}</h3>);
    else if (l.startsWith('> '))
      out.push(
        <div className="callout" key={k}>
          <p style={{ margin: 0 }}>{inline(l.slice(2))}</p>
        </div>,
      );
    else out.push(<p key={k}>{inline(l)}</p>);
  }
  return out;
}

function sections(path: string): string[] {
  const root = existsSync(resolve('docs/ARCHITECTURE.md')) ? process.cwd() : resolve('../..');
  return readFileSync(resolve(root, path), 'utf8').split(/^## .+$/m);
}

/* --- visual pieces --- */

function FlowDiagram() {
  const nodes = [
    { n: 'Step 1', title: 'Shielded ZEC holder', sub: 'NoirWallet unified address (u1). Balance and history hidden.', tone: 'amber' },
    { n: 'Step 2', title: 'Entry rail', sub: '1Click live quote, or Zcash OP_SHA256 timelocked P2SH.', tone: '' },
    { n: 'Step 3', title: 'NoirYieldVault, Chain 97', sub: 'Depth-12 Poseidon note tree. Your share is a hidden note.', tone: 'amber' },
    { n: 'Step 4', title: 'Venus vBNB market', sub: 'Pooled supply earns real lending interest, block by block.', tone: 'green' },
    { n: 'Step 5', title: 'Harvest or exit', sub: 'Yield to a fresh wallet, change-note keeps the rest earning.', tone: 'green' },
  ];
  return (
    <figure className="flow-diagram" aria-label="Protocol flow diagram: shielded ZEC enters through a quote or timelock, becomes a hidden note in the vault, earns in Venus, and harvests to a fresh wallet">
      <div className="flow-nodes">
        {nodes.map((node, i) => (
          <div key={node.title} style={{ display: 'contents' }}>
            {i > 0 && (
              <span className="flow-arrow" aria-hidden="true">
                <ArrowRight size={18} />
              </span>
            )}
            <div className="flow-node" data-tone={node.tone || undefined}>
              <span className="step-n">{node.n}</span>
              <strong>{node.title}</strong>
              <small>{node.sub}</small>
            </div>
          </div>
        ))}
      </div>
      <figcaption className="flow-loop">
        <span>
          <strong>Partial harvest loop:</strong> spend part of a note, the change-note returns to
          the vault and keeps compounding.
        </span>
        <span>
          <strong>Audit path:</strong> a viewing-key proof shows one position to an auditor, with
          zero spending authority.
        </span>
      </figcaption>
    </figure>
  );
}

function KeyDiagram() {
  return (
    <div className="key-diagram" aria-label="Two-key hierarchy: the spend secret stays in browser memory, the viewing key is derived one-way for selective disclosure">
      <div className="key-card" data-tone="secret">
        <h3 style={{ marginTop: 0 }}>
          <EyeOff size={17} aria-hidden="true" /> Spend secret
        </h3>
        <p>
          Random, generated in your browser, never transmitted. Whoever holds it can move the
          money, so it never leaves browser RAM.
        </p>
        <p>
          <code>nullifierHash = Poseidon2(spendSecret, noteSalt)</code>
        </p>
      </div>
      <span className="flow-arrow" aria-hidden="true">
        <ArrowRight size={20} />
      </span>
      <div className="key-card" data-tone="view">
        <h3 style={{ marginTop: 0 }}>
          <Eye size={17} aria-hidden="true" /> Viewing key
        </h3>
        <p>
          Derived one-way from the spend secret. Safe to disclose for one position: it proves
          ownership and yield, and cannot be reversed into spending power.
        </p>
        <p>
          <code>viewingKey = Poseidon2(spendSecret, 7771337)</code>
        </p>
      </div>
    </div>
  );
}

function GasBars() {
  const bars = [
    { label: 'Full private exit', gas: 340555 },
    { label: 'Deposit', gas: 790353 },
    { label: 'Atomic lock settle', gas: 783209 },
    { label: 'Partial harvest + change-note', gas: 871150 },
  ];
  const max = Math.max(...bars.map((b) => b.gas));
  return (
    <div className="gas-bars" role="img" aria-label="Measured gas costs: full exit 340,555; deposit 790,353; atomic lock settle 783,209; partial harvest with change-note 871,150">
      {bars.map((b, i) => (
        <div className="gas-bar" key={b.label}>
          <span>{b.label}</span>
          <span className="gas-track">
            <span
              className="gas-fill"
              style={{ display: 'block', width: `${(b.gas / max) * 100}%`, animationDelay: `${i * 70}ms` }}
            />
          </span>
          <output>{b.gas.toLocaleString('en-US')} gas</output>
        </div>
      ))}
    </div>
  );
}

function ChapterVisual({ id }: { id: string }) {
  const cfg = getVaultConfig();
  const vaultAddr = cfg.vaultAddress ?? 'pending';
  const adapterAddr = cfg.adapterAddress ?? 'pending';
  const exactCount = Object.values(cfg.sourcify ?? {}).filter((s) => s.match === 'exact_match').length;
  if (id === 'user-guide') return <UserFlowGuide />;
  if (id === 'purpose')
    return (
      <div className="callout" data-tone="warn" role="note">
        <h3>Read this first: honest status (V4 Micro-Beta)</h3>
        <p>
          BSC Mainnet Micro-Beta (Chain 56): all 4 stablecoin vaults (<code>vUSDC</code> Core,{' '}
          <code>vhUSDC</code> Liquidity Hub ERC-4626, <code>vUSDT</code> Core, <code>vhUSDT</code>{' '}
          Liquidity Hub ERC-4626) are live and <strong>13/13 Sourcify v2 exact_match</strong>,
          alongside the Chain 97 vBNB demo vault{' '}
          <code>0xe2b691930A35b048123Bd388e26ced1341738F8D</code> (V3.2 FINAL, internal security
          review: 0 open findings) and Chain 97 dUSDC sandbox{' '}
          <code>0xd35A24824Be52DEd73e6dfa19D8Bfe22d06E1384</code>. Covered by 158/158 tests (70
          contracts · 24 circuits · 13 zcash-core · 51 web) and{' '}
          <code>docs/CIRCUIT-AUDIT.md</code>. Phase-2 Groth16 keys use a single-contributor beacon
          pending MPC ceremony — keep pilot deposits small ($5–$50).
        </p>
      </div>
    );
  if (id === 'overview') return <FlowDiagram />;
  if (id === 'key-hierarchy') return <KeyDiagram />;
  if (id === 'circuits')
    return (
      <div className="doc-cards">
        <article className="doc-card">
          <h3 style={{ marginTop: 0 }}>NoirYieldSpend · 5,664 constraints</h3>
          <p>
            <strong>Public:</strong> stateRoot, nullifierHash, withdrawnShares, newCommitment,
            extDataHash, domain.
          </p>
          <p>
            <strong>Private witness:</strong> spendSecret, noteSalt, oldShares, Merkle path,
            change-note secrets.
          </p>
        </article>
        <article className="doc-card">
          <h3 style={{ marginTop: 0 }}>NoirYieldAudit · 1,240 constraints</h3>
          <p>
            <strong>Public:</strong> viewingKey, depositLeaf, nullifierHash, shares, domain.
          </p>
          <p>
            <strong>Private witness:</strong> spendSecret, noteSalt. Nothing else is disclosed.
          </p>
        </article>
      </div>
    );
  if (id === 'benchmarks') return <GasBars />;
  if (id === 'deployment')
    return (
      <>
        <div className="doc-cards">
          <article className="doc-card">
            <h3 style={{ marginTop: 0 }}>Two Chain 97 Sandboxes (Separate from 4 Chain 56 Mainnet Vaults)</h3>
            <p>
              <strong>vBNB 60s Sandbox</strong> (<code>0xe2b6…8F8D</code>, powers the zero-wallet
              walkthrough &amp; <code>/api/vault/merkle</code>) and{' '}
              <strong>dUSDC ERC-20 Sandbox</strong> (<code>0xd35A…1384</code>, demo BEP-20 + mock
              Venus; real Venus is live on Chain 56 &amp; fork-proven) — both use 50 bps relayer
              fees on exits.
            </p>
            <CopyValue value={vaultAddr} label="vault address" />
          </article>
          <article className="doc-card">
            <h3 style={{ marginTop: 0 }}>VenusVBNBAdapter</h3>
            <p>Supplies the pooled vault balance to the real Venus vBNB market.</p>
            <CopyValue value={adapterAddr} label="adapter address" />
          </article>
          <article className="doc-card">
            <h3 style={{ marginTop: 0 }}>Verification</h3>
            <p>
              Sourcify v2: <strong>13/13 Chain 56 Mainnet + {exactCount}/6 + 4/4 Chain 97 exact_match</strong>. Zero-key live audit:{' '}
              <strong>verify:live 33/33 PASS</strong>.
            </p>
            <p style={{ marginBottom: 0 }}>
              <Link href="/proof">Open Proof Ledger (/proof)</Link>
            </p>
          </article>
        </div>
        <div className="callout" data-tone="warn" role="note">
          <h3>Security disclosure for this deployment</h3>
          <p>
            Micro-beta pilot (Chain 56) + Testnet sandboxes (Chain 97). Covered by 158/158 tests
            (70 contracts · 24 circuits · 13 zcash-core · 51 web); internal security review
            (0 open findings, pending third-party external audit) on vBNB, stablecoin, and V4
            Zap/ERC-4626 contracts. Mainnet Phase-2 MPC remains required before accepting large TVL.
          </p>
        </div>
      </>
    );
  if (id === 'privacy-boundary')
    return (
      <div className="boundary-grid" style={{ marginTop: 0 }}>
        <div className="boundary-card">
          <div data-zone="private">
            <h3 style={{ marginTop: 0 }}>
              <EyeOff size={17} aria-hidden="true" /> Private, browser RAM only
            </h3>
            <ul>
              {['Spend secret and note salt', 'Merkle path and leaf position', 'Change-note secrets', 'Shielded Zcash address'].map((t) => (
                <li key={t}>
                  <Check size={15} aria-hidden="true" /> <span>{t}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="boundary-card">
          <div data-zone="public">
            <h3 style={{ marginTop: 0 }}>
              <Eye size={17} aria-hidden="true" /> Public on Chain 97
            </h3>
            <ul>
              {['Commitments, roots, nullifiers', 'Withdrawn shares and amounts', 'Recipient and relayer addresses', 'Timing of each transaction'].map((t) => (
                <li key={t}>
                  <Check size={15} aria-hidden="true" /> <span>{t}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    );
  if (id === 'quickstart')
    return (
      <ol className="quick-steps">
        <li>
          <strong>Install.</strong>
          <p>Node 22+ and pnpm 10+, then install the workspace. No keys needed to verify.</p>
        </li>
        <li>
          <strong>Run the suites.</strong>
          <p>158 automated tests (70 contracts · 24 circuits · 13 zcash-core · 51 web) and strict TypeScript checks across all four packages.</p>
        </li>
        <li>
          <strong>Audit the live deployment.</strong>
          <p>One command replays 33 checks against Chain 97 with zero private keys.</p>
          <CopyValue value="pnpm verify:live" label="verification command" />
        </li>
        <li>
          <strong>Or just click.</strong>
          <p>
            The studio runs the same flow in your browser with sponsored testnet gas.{' '}
            <Link href="/app?tab=vault&demo=1">Try the live 60s flow</Link>
          </p>
        </li>
      </ol>
    );
  if (id === 'roadmap')
    return (
      <div className="doc-cards">
        <article className="doc-card">
          <h3 style={{ marginTop: 0 }}>Phase 1 · Live Micro-Beta</h3>
          <p>
            4 BSC Mainnet Venus Core/Hub stablecoin vaults (13/13 Sourcify <code>exact_match</code>),
            Zero-EOA <code>CREATE2</code> Zap, gasless <code>relayWithdraw</code> (50 bps),
            Anti-AML-Freeze <code>NoirYieldAuditVerifier</code>, and Chain 97 60s demo.
          </p>
        </article>
        <article className="doc-card">
          <h3 style={{ marginTop: 0 }}>Phase 2 · Unified V2 Upgrade (Security Gate + ZEC-Exposed Yield)</h3>
          <p>
            Merges external third-party audit, public Groth16 MPC ceremony, and phased TVL caps
            with Delta-Matched Synthetic ZEC (80% <code>vhUSDT</code> + 20% 5× Long on Aster DEX),
            ZEC-native Covered Call Vaults, and modular ERC-4626 adapters (Lista, Aave V3, Pendle PT).
          </p>
        </article>
        <article className="doc-card">
          <h3 style={{ marginTop: 0 }}>Phase 3 · Institutional Scale</h3>
          <p>
            Scheduled viewing-key compliance SDK, deeper Merkle tree (&gt;4,096 notes/epoch),
            and self-sustaining yield-only performance fee loop.
          </p>
        </article>
      </div>
    );
  return null;
}

export function WhitepaperView() {
  const [intro = '', why = '', flow, bench, deploy, quick, privacy, roadmap, license] = sections('README.md');
  const [, keys, circuits, venus, rails = ''] = sections('docs/ARCHITECTURE.md');
  const marker = rails.indexOf('- **Nonce-Safe');
  const split = marker < 0 ? rails.length : marker;
  const content = [
    '',
    intro + '\n' + why,
    flow,
    keys,
    circuits,
    venus,
    rails.slice(0, split),
    rails.slice(split),
    bench,
    deploy,
    privacy,
    quick,
    roadmap,
  ];
  return (
    <main className="paper">
      <header className="paper-hero">
        <p className="kicker">Protocol library / Testnet edition</p>
        <h1>NoirYield whitepaper</h1>
        <p className="lede">
          Follow a share from shielded funding to selective disclosure: how the note tree, the two
          Groth16 circuits, the Venus adapter and the relayer fit together, with measured numbers
          and the honest limits stated up front.
        </p>
        <div className="actions">
          <Link className="launch pressable" href="/app?tab=vault&demo=1">
            Try the live 60s flow
          </Link>
          <Link href="/app?tab=attack">Run the Attack Lab</Link>
        </div>
        <dl className="paper-stats">
          <div className="paper-stat">
            <small>Venus vBNB APY, Chain 97</small>
            <strong>
              <LiveApyStat />
            </strong>
          </div>
          <div className="paper-stat">
            <small>Groth16 constraints</small>
            <strong>5,664 + 1,240</strong>
            <small>Spend and audit circuits, measured.</small>
          </div>
          <div className="paper-stat">
            <small>Note tree capacity</small>
            <strong>4,096 notes</strong>
            <small>Depth-12 Poseidon Merkle tree.</small>
          </div>
          <div className="paper-stat">
            <small>Live verification</small>
            <strong>33/33 checks</strong>
            <small>13/13 Chain 56 + 6/6 + 4/4 Chain 97 exact_match · 158/158 tests.</small>
          </div>
        </dl>
      </header>

      <details className="ny-acc doc-toc-mobile">
        <summary>
          <span>Contents: jump to a chapter</span>
          <ChevronDown size={18} aria-hidden="true" />
        </summary>
        <nav aria-label="Whitepaper chapters" className="ny-acc-body">
          {chapters.map(([id, name], i) => (
            <a key={id} href={`#${id}`}>
              <span className="n" style={{ fontFamily: 'var(--font-mono)', fontSize: '.74rem' }}>
                {String(i + 1).padStart(2, '0')}
              </span>
              <span>{name}</span>
            </a>
          ))}
        </nav>
      </details>

      <div className="doc-layout">
        <DocsToc chapters={chapters} />
        <div>
          {chapters.map(([id, title], i) => (
            <section key={id} id={id} className="doc-chapter" aria-labelledby={`${id}-title`}>
              <p className="kicker">Chapter {String(i + 1).padStart(2, '0')}</p>
              <h2 id={`${id}-title`}>{title}</h2>
              <ChapterVisual id={id} />
              {body(content[i])}
              {id === 'venus-adapter' && (
                <>
                  <p>Venus vBNB market on Chain 97:</p>
                  <CopyValue value={getVaultConfig().venusVbnb} label="Venus vBNB address" />
                </>
              )}
            </section>
          ))}
          <footer style={{ paddingTop: '2rem', borderTop: '1px solid var(--border-subtle)' }}>
            {body(license)}
            <p>
              <Link href="/app">Explore the vault in the studio</Link>
            </p>
          </footer>
        </div>
      </div>
    </main>
  );
}
