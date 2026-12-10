import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { sessionUser } from '../../server/auth.ts';
import { datasetPage } from '../../server/dataset.ts';
import { demoMode } from '../../server/settings.ts';
import { workspaceHome, workspacePaths } from '../../shared/navigation.ts';
import { DatasetExplorer } from '../dataset.tsx';
import { PublicNav } from '../public-nav.tsx';

export const metadata: Metadata = { title: 'Data library | Lost & Found Detective' };
export const dynamic = 'force-dynamic';

export default async function OpenData() {
  const demo = demoMode();
  const user = sessionUser(await headers());
  const entry = user ? workspacePaths[workspaceHome(user.role)] : demo ? workspacePaths.overview : workspacePaths.signin;
  const action = demo ? 'Open the demo' : user ? 'Open workspace' : 'Sign in';
  return <div className="landing">
    <PublicNav entry={entry} action={action} library />
    <main className="landing-main data-main page-enter" id="main-content"><DatasetExplorer initial={datasetPage(new URLSearchParams())} /></main>
  </div>;
}
