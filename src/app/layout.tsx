import type { Metadata } from 'next';
import { Inter, JetBrains_Mono, Space_Grotesk } from 'next/font/google';
import type { ReactNode } from 'react';
import { ThemeRoot } from '@/components/frame/ThemeRoot';
import { themeOf } from '@/model/layout-choices';
import { readLayoutChoices } from '@/server/layout-choices';
import './styles/base.css';
import './styles/frame.css';
import './styles/overview.css';
import './styles/map.css';
import './styles/traffic.css';
import './styles/panel.css';
import './styles/editor.css';
import './globals.css';
import './styles/room.css';
import './styles/drawer.css';
import './styles/grid.css';
import './styles/access.css';

// next/font downloads the fonts at build time and serves them from netatlas itself, so a browser
// never asks Google for them.
const inter = Inter({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-inter' });
const spaceGrotesk = Space_Grotesk({ subsets: ['latin'], weight: ['500', '600'], variable: '--font-space-grotesk' });
const jetbrainsMono = JetBrains_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-jetbrains-mono' });

export const metadata: Metadata = {
  title: 'netatlas',
  description: "See every Kubernetes cluster's network policies from one place.",
};

// The theme is written on the html by the server, so the first byte of every page, the sign-in page among them, is in
// the chosen theme, with or without scripts. Reading the cookie renders per request, as every page already does.
export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = themeOf(await readLayoutChoices());
  return (
    <html lang="en" data-theme={theme} className={`${inter.variable} ${spaceGrotesk.variable} ${jetbrainsMono.variable}`}>
      <body>
        <ThemeRoot initial={theme}>{children}</ThemeRoot>
      </body>
    </html>
  );
}
