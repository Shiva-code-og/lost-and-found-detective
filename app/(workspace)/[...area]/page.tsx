import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { sessionUser } from '../../../server/auth.ts';
import { hostedWorkspace, isVercel } from '../../../server/settings.ts';
import { afterSignIn, canAccessWorkspace, signInPath, workspaceHome, workspacePaths, workspaceScreen } from '../../../shared/navigation.ts';

export const dynamic = 'force-dynamic';
export const dynamicParams = false;

export function generateStaticParams() {
  return Object.values(workspacePaths).filter((path) => path !== workspacePaths.dataset).map((path) => ({ area: path.slice(1).split('/') }));
}

export default async function WorkspaceRoute({ params, searchParams }: {
  params: Promise<{ area: string[] }>;
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const screen = workspaceScreen(`/${(await params).area.join('/')}`);
  if (!screen || screen === 'dataset') notFound();
  const { next } = screen === 'signin' ? await searchParams : {};
  const requested = typeof next === 'string' ? workspaceScreen(next) : undefined;

  if (isVercel()) {
    const url = hostedWorkspace(requested && requested !== 'signin' && requested !== 'dataset' ? signInPath(requested) : workspacePaths[screen]);
    if (url) redirect(url);
    return <main className="login-layout"><section className="login-card" aria-labelledby="workspace-title">
      <h1 id="workspace-title">Campus workspace</h1>
      <p>The campus workspace is offline. Google sign-in, reports, and pickups will appear here when the workspace server is connected.</p>
      <Link href={workspacePaths.dataset} className="button button-primary">Browse the data library</Link>
    </section></main>;
  }

  const user = sessionUser(await headers());
  if (screen === 'signin') {
    if (user) redirect(afterSignIn(user.role, requested ? workspacePaths[requested] : null));
  } else if (!user) {
    redirect(signInPath(screen));
  } else if (!canAccessWorkspace(user.role, screen)) {
    redirect(workspacePaths[workspaceHome(user.role)]);
  }
  return null;
}
