import type { Metadata } from 'next';
import { datasetPage } from '../../server/dataset.ts';
import { DatasetExplorer } from '../dataset.tsx';
import { PublicNav, publicWorkspaceEntry } from '../public-nav.tsx';

export const metadata: Metadata = { title: 'Data library | Lost & Found Detective' };
export const dynamic = 'force-dynamic';

export default async function OpenData() {
  const { entry, action } = await publicWorkspaceEntry();
  return <div className="landing">
    <PublicNav entry={entry} action={action} library />
    <main className="landing-main data-main page-enter" id="main-content"><DatasetExplorer initial={datasetPage(new URLSearchParams())} /></main>
  </div>;
}
