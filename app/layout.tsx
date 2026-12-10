import type { Metadata } from 'next';
import '@fontsource-variable/dm-sans/wght.css';
import '@fontsource/instrument-serif/latin-400-italic.css';
import './styles.css';
import './website.css';

export const metadata: Metadata = {
  title: 'The Lost & Found Detective',
  description: 'Find your missing things on campus, verify ownership, and arrange a desk pickup.',
  icons: { icon: '/case-icon.svg' },
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
