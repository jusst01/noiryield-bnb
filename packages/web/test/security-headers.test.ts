import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config';
import robots from '../src/app/robots';
import sitemap from '../src/app/sitemap';

describe('pre-launch security headers & crawl metadata', () => {
  it('disables X-Powered-By header', () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it('sets required security headers on /(.*), no-store/noindex on /api/:path*, and preserves /zk/:path* cache', async () => {
    expect(nextConfig.headers).toBeDefined();
    const rules = await nextConfig.headers!();

    const globalRule = rules.find((r) => r.source === '/(.*)');
    expect(globalRule).toBeDefined();
    const globalMap = new Map(globalRule!.headers.map((h) => [h.key, h.value]));

    const csp = globalMap.get('Content-Security-Policy');
    expect(csp).toBeDefined();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("'wasm-unsafe-eval'");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain('https://bsc-testnet-rpc.publicnode.com');

    expect(globalMap.get('X-Content-Type-Options')).toBe('nosniff');
    expect(globalMap.get('X-Frame-Options')).toBe('DENY');
    expect(globalMap.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(globalMap.get('Permissions-Policy')).toContain('camera=()');
    expect(globalMap.get('Strict-Transport-Security')).toContain('max-age=63072000');

    const apiRule = rules.find((r) => r.source === '/api/:path*');
    expect(apiRule).toBeDefined();
    const apiMap = new Map(apiRule!.headers.map((h) => [h.key, h.value]));
    expect(apiMap.get('Cache-Control')).toBe('no-store');
    expect(apiMap.get('X-Robots-Tag')).toBe('noindex, nofollow');

    const zkRule = rules.find((r) => r.source === '/zk/:path*');
    expect(zkRule).toBeDefined();
    const zkMap = new Map(zkRule!.headers.map((h) => [h.key, h.value]));
    expect(zkMap.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
  });

  it('generates expected robots.txt rules and sitemap URLs', () => {
    const robotsConfig = robots();
    expect(robotsConfig.sitemap).toMatch(/\/sitemap\.xml$/);
    expect(robotsConfig.rules).toEqual([
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/api/'],
      },
    ]);

    const entries = sitemap();
    const urls = entries.map((e) => new URL(e.url).pathname);
    expect(urls).toEqual(['/', '/app', '/proof', '/docs', '/verify']);
  });
});
