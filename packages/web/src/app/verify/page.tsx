import Link from 'next/link';
import { SiteNavbar } from '@/components/landing/SiteNavbar';
import { ReceiptVerifier } from '@/components/proof/ReceiptVerifier';
import { getVaultConfig } from '@/lib/vault-config';
import organicData from '../../../../../evidence/venus-organic-accrual.json';

export default function VerifyReceiptPage() {
  const cfg = getVaultConfig();
  const demoTxs = (cfg.demoTxs ?? {}) as Record<string, Record<string, unknown>>;
  const demoHarvestTx = String(demoTxs.partialHarvest?.txHash ?? '');

  return (
    <div className="editorial">
      <SiteNavbar />
      <main className="paper">
        <header className="paper-hero">
          <p className="kicker">Mini-consumer · independent receipt verification</p>
          <h1>Verify a NoirYield receipt</h1>
          <p className="lede">
            A second surface that consumes NoirYield output without trusting it: recompute the
            Poseidon Merkle root in your browser, check a note commitment against that tree,
            and decode any vault transaction receipt straight from public{' '}
            <strong>BSC Mainnet (Chain 56)</strong> or <strong>BSC Testnet (Chain 97)</strong>{' '}
            RPC. No wallet, no keys, nothing to install.
          </p>
          <div className="actions">
            <Link className="launch pressable" href="/proof">
              Back to Proof Ledger
            </Link>
            <Link href="/app?tab=attack">Run the Attack Lab</Link>
          </div>
        </header>
        <ReceiptVerifier
          demoHarvestTx={demoHarvestTx}
          organicLeaf={organicData.note.leaf}
          organicLeafIndex={organicData.note.leafIndex}
        />
      </main>
    </div>
  );
}
