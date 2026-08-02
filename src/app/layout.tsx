import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Company Data Explorer',
  description: 'Internal company directory powered by PostgreSQL',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>): React.ReactElement {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
