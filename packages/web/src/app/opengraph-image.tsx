import { ImageResponse } from 'next/og';

export const alt = 'NoirYield — Private savings, real DeFi yield';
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
            'radial-gradient(circle at 86% 18%, rgba(31, 185, 129, 0.22), transparent 44%), linear-gradient(145deg, #08100D 0%, #0F1E18 58%, #08100D 100%)',
          color: '#EDF4F0',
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
            <span style={{ color: '#1FB981' }}>.</span>
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: '8px 18px',
              borderRadius: 999,
              border: '1px solid rgba(31, 185, 129, 0.4)',
              background: 'rgba(31, 185, 129, 0.12)',
              color: '#6EE7B7',
              fontSize: 18,
              letterSpacing: 1.2,
            }}
          >
            PRIVATE YIELD VAULT · ZCASH × VENUS
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 22, maxWidth: 960 }}>
          <div style={{ fontSize: 66, fontWeight: 700, lineHeight: 1.06, letterSpacing: -1.5 }}>
            Private savings, real DeFi yield.
          </div>
          <div style={{ fontSize: 28, lineHeight: 1.38, color: '#A9BCB3' }}>
            Shielded Zcash vaults backed by Venus Protocol vUSDC (3.77%), vUSDT (3.54%), and live
            vBNB with in-browser Groth16 partial harvest proofs.
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: '1px solid rgba(226, 240, 233, 0.14)',
            paddingTop: 26,
            color: '#7F968B',
            fontSize: 20,
          }}
        >
          <span>129/129 Tests · Astra Audit GO · Sourcify exact_match</span>
          <span style={{ color: '#EDF4F0' }}>noiryield-bnb-jusst.vercel.app</span>
        </div>
      </div>
    ),
    size,
  );
}
