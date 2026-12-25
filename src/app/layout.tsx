import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Pathfinder 2.0 — Intelligent Routing & Algorithm Simulation Platform',
  description:
    'Interactive geospatial routing, algorithm visualization, simulation, and benchmarking platform on real road networks and grids.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning className="h-full">
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  const storedTheme = localStorage.getItem('theme');
                  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
                  if (storedTheme === 'dark' || (!storedTheme && prefersDark)) {
                    document.documentElement.classList.add('dark');
                  } else {
                    document.documentElement.classList.remove('dark');
                  }
                  const storedPalette = localStorage.getItem('palette');
                  if (storedPalette === 'cb') {
                    document.documentElement.setAttribute('data-palette', 'cb');
                  }
                } catch (e) {}
              })();
            `,
          }}
        />
      </head>
      <body className="h-full w-full bg-bg text-fg overflow-hidden flex flex-col font-sans select-none antialiased">
        {children}
      </body>
    </html>
  );
}
