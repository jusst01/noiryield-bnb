'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Menu, Moon, Sun, X } from 'lucide-react';

const links = [
  ['Vaults', '/#vaults'],
  ['How It Works', '/#how-it-works'],
  ['Economics', '/#impact'],
  ['Proof Ledger', '/proof'],
  ['Verify', '/verify'],
  ['Docs', '/docs'],
] as const;

export function SiteNavbar() {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const pathname = usePathname();

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    let storedDark = false;
    try {
      storedDark = localStorage.getItem('ny-theme') === 'dark';
    } catch {
      // Ignore storage errors in private browsing
    }
    if (document.documentElement.dataset.theme === 'dark' || storedDark) {
      document.documentElement.dataset.theme = 'dark';
      setTheme('dark');
    }
  }, []);

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    if (next === 'dark') {
      document.documentElement.dataset.theme = 'dark';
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
          <span className="wordmark-mark" aria-hidden="true" />
          NoirYield<span className="wordmark-dot">.</span>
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
              (href === '/docs' && pathname === '/docs') ||
              (href === '/proof' && pathname === '/proof') ||
              (href === '/verify' && pathname === '/verify');
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setOpen(false)}
                aria-current={active ? 'page' : undefined}
                data-active={active ? 'true' : undefined}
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
            {pathname === '/app' ? 'Studio' : 'Open App'}
          </Link>
          <button
            type="button"
            onClick={toggleTheme}
            className="theme-toggle pressable"
            aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
            title={theme === 'light' ? 'Dark obsidian mode' : 'Daylight mode'}
          >
            {theme === 'light' ? (
              <Moon size={16} aria-hidden="true" />
            ) : (
              <Sun size={16} aria-hidden="true" />
            )}
          </button>
        </nav>
      </div>
    </header>
  );
}
