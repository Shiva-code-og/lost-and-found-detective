import Link from 'next/link';
import { headers } from 'next/headers';
import { ArrowRight, ScanSearch, ShieldCheck, KeyRound } from 'lucide-react';
import { sessionUser } from '../server/auth.ts';
import { appConfig } from '../server/firebase-config.ts';
import { demoMode, hostedWorkspace, isVercel } from '../server/settings.ts';
import { workspaceHome, workspacePaths } from '../shared/navigation.ts';
import { LegacyWorkspaceLink } from './landing.tsx';
import { PublicNav } from './public-nav.tsx';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const hosted = isVercel();
  const demo = !hosted && demoMode();
  const user = hosted ? null : sessionUser(await headers());
  const google = !hosted && Boolean(appConfig().firebase);
  const entry = hosted ? hostedWorkspace(workspacePaths.signin) : user ? workspacePaths[workspaceHome(user.role)] : demo ? workspacePaths.overview : workspacePaths.signin;
  const action = demo ? 'Open the demo' : user || hosted ? 'Open workspace' : 'Sign in';
  return <div className="landing">
    <LegacyWorkspaceLink />
    <PublicNav entry={entry} action={action} />
    <main className="landing-main" id="main-content">
      <section className="public-hero" aria-labelledby="public-title">
        <div className="public-copy">
          <h1 id="public-title"><span>Lost something on campus?</span><em>Let’s find it.</em></h1>
          <p>Report lost or found items, get private match alerts, and arrange a pickup with the campus desk.</p>
          <div className="hero-actions"><Link className="button button-accent public-action" href={entry ?? workspacePaths.dataset}>{entry ? (google && !user ? 'Sign in with Google' : action) : 'Browse the data library'}<ArrowRight size={18} /></Link><a className="button button-ghost public-action" href="#how-it-works">How it works</a></div>
        </div>
        <div className="public-art"><img src="/campus-library.webp" alt="Students studying in a university library reading room" fetchPriority="high" /></div>
      </section>
      <section className="public-workflow" id="how-it-works" aria-labelledby="workflow-title">
        <div className="section-heading"><h2 id="workflow-title">From report to return</h2></div>
        <div className="public-workflow-grid">
          <article><span className="stat-icon stat-brand"><ScanSearch size={22} /></span><div><h3>Report an item</h3><p>Add a photo or describe the item. Get a <strong>private alert</strong> when there’s a likely match.</p></div></article>
          <article><span className="stat-icon stat-yellow"><ShieldCheck size={22} /></span><div><h3>Verify ownership</h3><p>Share identifying details and supporting evidence for <strong>staff review</strong>.</p></div></article>
          <article><span className="stat-icon stat-green"><KeyRound size={22} /></span><div><h3>Collect it at the desk</h3><p>Bring your campus ID and <strong>one-time pickup code</strong> to complete the handoff.</p></div></article>
        </div>
      </section>
    </main>
    <footer className="public-footer landing-main"><Link href="/">Lost &amp; Found Detective</Link><Link href={workspacePaths.dataset}>Data library<ArrowRight size={15} /></Link></footer>
  </div>;
}
