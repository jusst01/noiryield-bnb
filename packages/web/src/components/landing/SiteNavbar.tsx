'use client';
import Link from 'next/link';
import { useState } from 'react';

const links = [['Overview', '/'], ['How It Works', '/#how-it-works'], ['Compare', '/#compare'], ['Docs & Whitepaper', '/docs']] as const;
export function SiteNavbar() {
  const [open, setOpen] = useState(false);
  return <header className="site-nav" onKeyDown={e => { if (e.key === 'Escape' && open) { setOpen(false); document.getElementById('nav-toggle')?.focus(); } }}><div className="folio nav-row">
    <Link href="/" className="wordmark" onClick={() => setOpen(false)}>NoirYield<span>.</span></Link>
    <button id="nav-toggle" className="nav-toggle" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} aria-controls="site-links" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Menu'}</button>
    <nav id="site-links" aria-label="Primary" data-open={open ? 'true' : 'false'}>{links.map(([label, href]) => <Link key={href} href={href} onClick={() => setOpen(false)}>{label}</Link>)}<Link className="launch" href="/app" onClick={() => setOpen(false)}>Launch Studio ↗</Link></nav>
  </div></header>;
}
