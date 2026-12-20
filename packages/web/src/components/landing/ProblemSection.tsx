const problems = [
  ['Idle Shielded ZEC (0% APY)', 'A shielded balance keeps your savings private. Left in the wallet, it earns no interest.'],
  ['Public DeFi Doxxing on BscScan', 'Supply from your own BNB address and anyone with that address can follow your deposits, balance changes and exits.'],
  ['Why Fixed-Denomination Mixers Break Yield', 'A fixed-size note comes out whole. Interest changes its value, and taking just the gain needs a way to return private change.'],
];
export function ProblemSection() {
  return <section className="chapter folio" aria-labelledby="problem-title"><p className="kicker">01 / The problem</p><h2 id="problem-title">The cost of earning in public.</h2><div className="problem-grid">{problems.map(([title, text], i) => <article key={title}><span className="index">0{i + 1}</span><h3>{title}</h3><p>{text}</p></article>)}</div></section>;
}
