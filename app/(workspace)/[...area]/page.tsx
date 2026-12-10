import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { sessionUser } from '../../../server/auth.ts';
import { demoMode } from '../../../server/settings.ts';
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
