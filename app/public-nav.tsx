import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { workspacePaths } from '../shared/navigation.ts';
import { Brand } from './ui.tsx';

export function PublicNav({ entry, action, library = false }: { entry: string | null; action: string; library?: boolean }) {
  return <header className="landing-bar"><a className="skip-link" href="#main-content">Skip to content</a><Link href="/" className="brand-button" aria-label="Lost and Found Detective home"><Brand /></Link>
    <nav aria-label="Main navigation"><Link className="landing-text-link public-data-link" href={workspacePaths.dataset} aria-current={library ? 'page' : undefined}>Data library</Link>
      <Link className="landing-text-link how-link" href="/#how-it-works">How it works</Link>
      {entry && <Link href={entry} className="button button-outline button-small">{action}<ArrowRight size={15} /></Link>}</nav>
  </header>;
}
