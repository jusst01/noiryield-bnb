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
              <Link href="/docs#deployment">Deployment</Link>
              <a
                href="https://testnet.bscscan.com/address/0x62E08dE70C857E1A3033EF84fA91CFc2eb5E88ca"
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
    </div>
  );
}
