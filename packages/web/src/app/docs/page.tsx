import Link from 'next/link';
import { SiteNavbar } from '@/components/landing/SiteNavbar';
import { WhitepaperView } from '@/components/docs/WhitepaperView';

export const metadata = {
  title: 'Protocol whitepaper | NoirYield',
  description:
    'Note ownership, proof signals, Venus settlement and independent verification, with live Chain 97 numbers and honest security disclosure.',
};

export default function Docs() {
  return (
    <div className="editorial">
      <SiteNavbar />
      <WhitepaperView />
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
              <Link href="/proof">Proof Ledger</Link>
              <Link href="/verify">Verify Receipt</Link>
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
            <span>Micro-Beta on BSC Mainnet (4 stablecoin vaults, single-contributor Phase-2 beacon pending MPC) + Chain 97 Testnet demo. No token offering.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
