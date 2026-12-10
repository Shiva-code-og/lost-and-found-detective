import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { sessionUser } from '../../../server/auth.ts';
import { demoMode, hostedWorkspace, isVercel } from '../../../server/settings.ts';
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

  if (isVercel()) {
    const url = hostedWorkspace(workspacePaths[screen]);
    if (url) redirect(url);
    return <main className="login-layout"><section className="login-card" aria-labelledby="workspace-title">
      <h1 id="workspace-title">Campus workspace</h1>
      <p>Reporting, sign-in, and pickup require the campus workspace server.</p>
      <Link href={workspacePaths.dataset} className="button button-primary">Browse the data library</Link>
    </section></main>;
  }

  const user = sessionUser(await headers());
  if (screen === 'signin') {
    if (user) {
      const { next } = await searchParams;
      redirect(afterSignIn(user.role, typeof next === 'string' ? next : null));
    }
  } else if (!user) {
    if (!demoMode()) redirect(signInPath(screen));
  } else if (!canAccessWorkspace(user.role, screen)) {
    redirect(workspacePaths[workspaceHome(user.role)]);
  }
  return null;
}
