import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { sessionUser } from '../../server/auth.ts';
import { datasetPage } from '../../server/dataset.ts';
import { demoMode, hostedWorkspace, isVercel } from '../../server/settings.ts';
import { workspaceHome, workspacePaths } from '../../shared/navigation.ts';
import { DatasetExplorer } from '../dataset.tsx';
import { PublicNav } from '../public-nav.tsx';

export const metadata: Metadata = { title: 'Data library | Lost & Found Detective' };
export const dynamic = 'force-dynamic';

export default async function OpenData() {
  const hosted = isVercel();
  const demo = !hosted && demoMode();
  const user = hosted ? null : sessionUser(await headers());
  const entry = hosted ? hostedWorkspace(workspacePaths.signin) : user ? workspacePaths[workspaceHome(user.role)] : demo ? workspacePaths.overview : workspacePaths.signin;
  const action = demo ? 'Open the demo' : user || hosted ? 'Open workspace' : 'Sign in';
  return <div className="landing">
    <PublicNav entry={entry} action={action} library />
    <main className="landing-main data-main page-enter" id="main-content"><DatasetExplorer initial={datasetPage(new URLSearchParams())} /></main>
  </div>;
}
