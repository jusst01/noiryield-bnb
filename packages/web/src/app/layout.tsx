import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'NoirYield BNB',
  description: 'Shielded Zcash-to-BNB yield vault backed by Venus vBNB and Groth16 proofs.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
