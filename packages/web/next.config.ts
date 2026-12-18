import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: [
    '@noiryield/zcash-core',
    '@rhea-finance/zcash-wallet-adapter',
    '@noir-wallet/sdk',
  ],
  async headers() {
    return [
      {
        source: '/zk/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
