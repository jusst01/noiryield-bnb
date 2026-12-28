import { ImageResponse } from 'next/og';

export const alt = 'NoirYield — Private positions, public yield';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '68px 76px',
          background:
            'radial-gradient(circle at 85% 20%, rgba(240, 185, 11, 0.16), transparent 42%), linear-gradient(145deg, #090b10 0%, #10141f 60%, #090b10 100%)',
          color: '#f5f7fb',
          fontFamily: 'sans-serif',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', fontSize: 34, fontWeight: 700 }}>
            <span>NoirYield</span>
            <span style={{ color: '#f0b90b' }}>.</span>
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: '8px 18px',
              borderRadius: 999,
              border: '1px solid rgba(240, 185, 11, 0.35)',
              background: 'rgba(240, 185, 11, 0.08)',
              color: '#f5d25d',
              fontSize: 18,
              letterSpacing: 1.2,
            }}
          >
            ZCASH × BNB × VENUS
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 22, maxWidth: 960 }}>
          <div style={{ fontSize: 66, fontWeight: 700, lineHeight: 1.08, letterSpacing: -1.5 }}>
            Private positions, public yield.
          </div>
          <div style={{ fontSize: 28, lineHeight: 1.38, color: '#b7c0d1' }}>
            Shielded Zcash-to-BNB yield vault backed by live Venus Protocol markets, in-browser
            BN254 Groth16 partial harvest proofs, and selective viewing-key audits.
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: '1px solid rgba(255,255,255,0.12)',
            paddingTop: 26,
            color: '#8f99ad',
            fontSize: 20,
          }}
        >
          <span>Sourcify exact_match · Astra Audit GO · BSC Testnet Chain 97</span>
          <span style={{ color: '#e6ebf5' }}>noiryield-bnb-jusst.vercel.app</span>
        </div>
      </div>
    ),
    size,
  );
}
