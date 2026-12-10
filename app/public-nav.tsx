import Link from 'next/link';
import { headers } from 'next/headers';
import { ArrowRight } from 'lucide-react';
import { sessionUser } from '../server/auth.ts';
import { appConfig } from '../server/firebase-config.ts';
import { demoMode, hostedWorkspace, isVercel } from '../server/settings.ts';
import { workspaceHome, workspacePaths } from '../shared/navigation.ts';
import { Brand } from './ui.tsx';

export async function publicWorkspaceEntry() {
  if (isVercel()) return { entry: hostedWorkspace(workspacePaths.signin) ?? workspacePaths.signin, action: 'Open workspace' };
  const user = sessionUser(await headers());
  if (user) return { entry: workspacePaths[workspaceHome(user.role)], action: 'Open workspace' };
  const action = demoMode() ? 'Open workspace' : appConfig().firebase ? 'Sign in with Google' : 'Sign in';
  return { entry: workspacePaths.signin, action };
}

export function PublicNav({ entry, action, library = false }: { entry: string; action: string; library?: boolean }) {
  return <header className="landing-bar"><a className="skip-link" href="#main-content">Skip to content</a><Link href="/" className="brand-button" aria-label="Lost and Found Detective home"><Brand /></Link>
    <nav aria-label="Main navigation"><Link className="landing-text-link public-data-link" href={workspacePaths.dataset} aria-current={library ? 'page' : undefined}>Data library</Link>
      <Link className="landing-text-link how-link" href="/#how-it-works">How it works</Link>
      <Link href={entry} className="button button-outline button-small">{action}<ArrowRight size={15} /></Link></nav>
  </header>;
}
