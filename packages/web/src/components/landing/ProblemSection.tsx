import { Eye, EyeOff } from 'lucide-react';
import { Reveal } from '@/components/ui/primitives';

/* Problem section, split composition: argument on the left, a concrete
   "what the explorer shows" ledger on the right. Ledger rows are an
   illustrative mock of public explorer fields, labeled as such. */
const problems = [
  {
    title: 'Shielded ZEC earns nothing sitting still',
    text: 'A shielded balance keeps your savings private. Left in the wallet it earns 0% interest, so privacy quietly costs you the yield.',
  },
  {
    title: 'Public DeFi shows everyone your position',
    text: 'Supply from your own BNB address and anyone with that address can follow your deposits, balance changes, compounding and exits on BscScan, forever.',
  },
  {
    title: 'Fixed-size mixers cannot pay growing yield',
    text: 'A fixed-denomination note comes out whole. Interest changes its value every block, and taking just the gain needs a private way to return the change.',
  },
];

const ledger = [
  { what: 'Deposit from 0x7f3a…9c21', detail: 'Venus vBNB supply, public explorer entry', amt: '+1.0000 BNB', priv: false },
  { what: 'Balance of 0x7f3a…9c21', detail: 'Readable by anyone, any time', amt: '1.0542 BNB', priv: false },
  { what: 'Withdrawal to 0x7f3a…9c21', detail: 'Same wallet in, same wallet out', amt: '-0.0542 BNB', priv: false },
  { what: 'NoirYield vault total', detail: 'Pool size public, your share hidden', amt: 'hidden note', priv: true },
];

export function ProblemSection() {
  return (
    <section className="chapter folio" aria-labelledby="problem-title">
      <div className="section-head">
        <p className="kicker">01 / The problem</p>
        <h2 id="problem-title">The cost of earning in public.</h2>
        <p className="section-lede">
          Today you pick one: keep ZEC private and earn nothing, or earn yield and publish your
          position. NoirYield exists so you do not have to pick.
        </p>
      </div>
      <div className="problem-layout">
        <div className="problem-list">
          {problems.map((p, i) => (
            <Reveal as="article" key={p.title} delay={i * 60}>
              <span className="index">0{i + 1}</span>
              <h3>{p.title}</h3>
              <p>{p.text}</p>
            </Reveal>
          ))}
        </div>
        <Reveal delay={120}>
          <figure
            className="ledger-mock"
            aria-label="Illustrative explorer view: a public Venus deposit next to a hidden NoirYield note"
          >
            <div className="ledger-head">
              <span>What a block explorer shows</span>
              <span>illustrative</span>
            </div>
            {ledger.map((row, i) => (
              <div
                className="ledger-row"
                data-private={row.priv}
                key={row.what}
                style={{ animationDelay: `${i * 70}ms` }}
              >
                <span>
                  {row.priv ? (
                    <EyeOff size={14} aria-hidden="true" />
                  ) : (
                    <Eye size={14} aria-hidden="true" />
                  )}{' '}
                  {row.what}
                  <br />
                  <small>{row.detail}</small>
                </span>
                <span className="amt">{row.amt}</span>
              </div>
            ))}
          </figure>
          <p className="hero-hint">
            The first three rows are what a normal Venus deposit publishes. The last row is the
            NoirYield version: the pool total stays public, your slice of it does not.
          </p>
        </Reveal>
      </div>
    </section>
  );
}
