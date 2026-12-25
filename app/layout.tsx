import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Twiggy Genie', description: 'Say what you feel like eating. Genie finds a dish that fits your diet, allergies and budget, and orders only after you say yes.',
};
export const viewport: Viewport = { themeColor: '#1f3a2e' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
