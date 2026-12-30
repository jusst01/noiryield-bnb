'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Menu, Moon, Sun, X } from 'lucide-react';

const overviewItems = [
  { label: 'Vaults', desc: '4 live Venus Core & Hub pools', href: '/#vaults' },
  { label: 'How It Works', desc: 'Private note to harvest flow', href: '/#how-it-works' },
  { label: 'Economics', desc: 'Yield vs spread & leakage data', href: '/#impact' },
  { label: 'Roadmap V2', desc: 'Delta-Matched simulator & model', href: '/#roadmap' },
] as const;

const proofItems = [
  { label: 'Proof Ledger', desc: '13/13 Sourcify & fork proofs', href: '/proof' },
  { label: 'Verify Receipt', desc: 'Independent Chain 56/97 checker', href: '/verify' },
] as const;

type OpenMenu = 'overview' | 'proof' | null;

export function SiteNavbar() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const pathname = usePathname();
  const navRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMobileOpen(false);
    setOpenMenu(null);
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

  useEffect(() => {
    if (!openMenu) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [openMenu]);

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

  const isOnApp = pathname === '/app';
  const isOnProof = pathname === '/proof' || pathname === '/verify';

  return (
    <header
      className="site-nav"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          if (openMenu) {
            setOpenMenu(null);
          } else if (mobileOpen) {
            setMobileOpen(false);
            document.getElementById('nav-toggle')?.focus();
          }
        }
      }}
    >
      <div className="folio nav-row" ref={navRef}>
        <Link
          href="/"
          className="wordmark"
          onClick={() => {
            setMobileOpen(false);
            setOpenMenu(null);
          }}
          aria-label="NoirYield home"
        >
          <span className="wordmark-mark" aria-hidden="true" />
          NoirYield<span className="wordmark-dot">.</span>
        </Link>

        <button
          id="nav-toggle"
          type="button"
          className="nav-toggle pressable"
          aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={mobileOpen}
          aria-controls="site-links"
          onClick={() => setMobileOpen(!mobileOpen)}
        >
          {mobileOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
          {mobileOpen ? ' Close' : ' Menu'}
        </button>

        <nav id="site-links" aria-label="Primary" data-open={mobileOpen ? 'true' : 'false'}>
          {/* DESKTOP: 3 concise items (Overview ▾, Proof ▾, Docs) */}
          <div className="nav-dropdown hidden-mobile">
            <button
              type="button"
              className="nav-dropdown-trigger"
              aria-expanded={openMenu === 'overview'}
              data-open={openMenu === 'overview' ? 'true' : 'false'}
              data-active={pathname === '/' ? 'true' : undefined}
              onClick={() => setOpenMenu((m) => (m === 'overview' ? null : 'overview'))}
            >
              <span>Overview</span>
              <ChevronDown size={14} className="nav-chevron" aria-hidden="true" />
            </button>
            <div
              className="nav-dropdown-menu"
              data-open={openMenu === 'overview' ? 'true' : 'false'}
              role="menu"
              aria-label="Overview sections"
            >
              {overviewItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  role="menuitem"
                  className="nav-dropdown-item"
                  onClick={() => setOpenMenu(null)}
                >
                  <strong>{item.label}</strong>
                  <span>{item.desc}</span>
                </Link>
              ))}
            </div>
          </div>

          <div className="nav-dropdown hidden-mobile">
            <button
              type="button"
              className="nav-dropdown-trigger"
              aria-expanded={openMenu === 'proof'}
              data-open={openMenu === 'proof' ? 'true' : 'false'}
              data-active={isOnProof ? 'true' : undefined}
              onClick={() => setOpenMenu((m) => (m === 'proof' ? null : 'proof'))}
            >
              <span>Proof</span>
              <ChevronDown size={14} className="nav-chevron" aria-hidden="true" />
            </button>
            <div
              className="nav-dropdown-menu"
              data-open={openMenu === 'proof' ? 'true' : 'false'}
              role="menu"
              aria-label="Verification and proof pages"
            >
              {proofItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  role="menuitem"
                  className="nav-dropdown-item"
                  aria-current={pathname === item.href ? 'page' : undefined}
                  onClick={() => setOpenMenu(null)}
                >
                  <strong>{item.label}</strong>
                  <span>{item.desc}</span>
                </Link>
              ))}
            </div>
          </div>

          <Link
            href="/docs"
            className="hidden-mobile"
            onClick={() => setOpenMenu(null)}
            aria-current={pathname === '/docs' ? 'page' : undefined}
            data-active={pathname === '/docs' ? 'true' : undefined}
          >
            Docs
          </Link>

          {/* MOBILE GROUPED LINKS */}
          <div className="mobile-nav-groups">
            <span className="mobile-nav-label">Overview</span>
            {overviewItems.map((item) => (
              <Link key={item.href} href={item.href} onClick={() => setMobileOpen(false)}>
                {item.label}
              </Link>
            ))}
            <span className="mobile-nav-label">Proof</span>
            {proofItems.map((item) => (
              <Link key={item.href} href={item.href} onClick={() => setMobileOpen(false)}>
                {item.label}
              </Link>
            ))}
            <span className="mobile-nav-label">Whitepaper</span>
            <Link href="/docs" onClick={() => setMobileOpen(false)}>
              Docs
            </Link>
          </div>

          {/* Hide redundant Studio pill when already on /app */}
          {!isOnApp && (
            <Link
              className="launch pressable"
              href="/app"
              onClick={() => {
                setMobileOpen(false);
                setOpenMenu(null);
              }}
            >
              Open App
            </Link>
          )}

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
