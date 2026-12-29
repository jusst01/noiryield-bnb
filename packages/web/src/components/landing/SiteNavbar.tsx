'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Menu, Moon, Sun, X } from 'lucide-react';

/* Sticky navbar: active-route marker, 44px tap targets, smooth mobile
   panel, Escape closes and returns focus. */
const links = [
  ['Overview', '/'],
  ['How It Works', '/#how-it-works'],
  ['Compare', '/#compare'],
  ['Proof Ledger', '/proof'],
  ['Docs & Whitepaper', '/docs'],
] as const;

export function SiteNavbar() {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const pathname = usePathname();
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (document.documentElement.dataset.theme === 'light') {
      setTheme('light');
    }
  }, []);
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (next === 'light') {
      document.documentElement.dataset.theme = 'light';
    } else {
      delete document.documentElement.dataset.theme;
    }
    try {
      localStorage.setItem('ny-theme', next);
    } catch {
      // Ignore storage errors in private browsing
    }
  };
  return (
    <header
      className="site-nav"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          setOpen(false);
          document.getElementById('nav-toggle')?.focus();
        }
      }}
    >
      <div className="folio nav-row">
        <Link href="/" className="wordmark" onClick={() => setOpen(false)} aria-label="NoirYield home">
          NoirYield<span>.</span>
        </Link>
        <button
          id="nav-toggle"
          type="button"
          className="nav-toggle pressable"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="site-links"
          onClick={() => setOpen(!open)}
        >
          {open ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
          {open ? ' Close' : ' Menu'}
        </button>
        <nav id="site-links" aria-label="Primary" data-open={open ? 'true' : 'false'}>
          {links.map(([label, href]) => {
            const active =
              href === '/'
                ? pathname === '/'
                : href === '/docs'
                  ? pathname === '/docs'
                  : href === '/proof'
                    ? pathname === '/proof'
                    : false;
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setOpen(false)}
                aria-current={active ? 'page' : undefined}
                style={active ? { color: '#f4b728', fontWeight: 600 } : undefined}
              >
                {label}
              </Link>
            );
          })}
          <Link
            className={pathname === '/app' ? 'studio-active-pill pressable' : 'launch pressable'}
            href="/app"
            onClick={() => setOpen(false)}
            aria-current={pathname === '/app' ? 'page' : undefined}
          >
            {pathname === '/app' ? 'Studio' : 'Launch Studio'}
          </Link>
          <button
            type="button"
            onClick={toggleTheme}
            className="theme-toggle pressable"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
          >
            {theme === 'dark' ? (
              <Sun size={16} aria-hidden="true" />
            ) : (
              <Moon size={16} aria-hidden="true" />
            )}
          </button>
        </nav>
      </div>
    </header>
  );
}
