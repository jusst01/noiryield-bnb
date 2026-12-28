import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['poseidon-lite'],
  transpilePackages: [
    '@noiryield/zcash-core',
    '@rhea-finance/zcash-wallet-adapter',
    '@noir-wallet/sdk',
  ],
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve = config.resolve ?? {};
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        readline: false,
        path: false,
        os: false,
        crypto: false,
        stream: false,
        worker_threads: false,
      };
    }
    return config;
  },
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
