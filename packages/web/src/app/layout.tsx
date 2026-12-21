import type { Metadata } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { NoirYieldProvider } from '@/lib/wallet-providers';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  // Variable font: enables the 510/590 signature weights of the type system.
  variable: '--font-inter',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'NoirYield: Private positions, public yield',
  description:
    'Institutional privacy-preserving Zcash-to-BNB yield vault backed by live Venus Protocol vBNB, in-browser BN254 Groth16 partial harvest proofs, and selective viewing-key compliance audits.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body>
        <NoirYieldProvider>{children}</NoirYieldProvider>
      </body>
    </html>
  );
}
