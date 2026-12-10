'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Bell, Check, ChevronDown, LogOut, ShieldCheck, X } from 'lucide-react';
import { roles, type Kind, type Role } from '../shared/catalog.ts';
import { afterSignIn, canAccessWorkspace, deskScreens, deskView, signInPath, workspaceNav, workspacePaths, workspaceScreen, type WorkspaceScreen as Screen } from '../shared/navigation.ts';
import type { AppConfig, Dashboard, Desk, FirebaseWeb, Report, User } from '../shared/types.ts';
import { DeskWorkspace } from './desk.tsx';
import { FinderDashboard, FinderHandoffs } from './finder.tsx';
import { Inbox, MyReports, Overview, ReportDetails, ReportForm, VerifyClaim } from './reporter.tsx';
import { api, Avatar, Brand, Busy, EngineStatus, ErrorNote, errorText, post } from './ui.tsx';

const screens = {
  overview: 'Dashboard', reports: 'My reports', notifications: 'Notifications',
  claims: 'My claims', finder: 'Finder dashboard', handoffs: 'My handoffs', dataset: 'Data library', desk: 'Desk dashboard',
} as const;
type Panel = { type: 'form'; kind: Kind; edit?: Report } | { type: 'report' | 'notice'; id: string };

export function Workspace() {
  const router = useRouter();
  const screen = workspaceScreen(usePathname()) || 'overview';
  const [state, setState] = useState<Dashboard | null>(null);
  const [desk, setDesk] = useState<Desk | null>(null);
  const [handoffs, setHandoffs] = useState<Report[] | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [banner, setBanner] = useState('');
  const [error, setError] = useState('');
  const [switching, setSwitching] = useState(false);
  const [menu, setMenu] = useState(false);
  const [live, setLive] = useState(false);
  const [liveVersion, setLiveVersion] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);
  const currentScreen = useRef<Screen>(screen);
  const generation = useRef(0);
  const sequence = useRef(0);
  const applied = useRef(0);
  const locked = useRef(true);
  const started = useRef(false);

  const navigate = useCallback((value: Screen, status?: string) => {
    currentScreen.current = value; setPanel(null); setMenu(false);
    router.push(status ? `${workspacePaths[value]}?status=${encodeURIComponent(status)}` : workspacePaths[value]);
  }, [router]);

  const refresh = useCallback(async () => {
    if (locked.current) return;
    const cycle = generation.current;
    const id = ++sequence.current;
    const next = await api<Dashboard>('state');
    if (cycle !== generation.current || id < applied.current) return;
    applied.current = id;
    setState(next);
    if (next.user?.role === 'staff' && deskView(currentScreen.current)) {
      const deskData = await api<Desk>('desk');
      if (cycle === generation.current && id >= applied.current) setDesk(deskData);
    }
    if (next.user?.role === 'finder' && currentScreen.current === 'handoffs') {
      const found = await api<Report[]>('finder/handoffs');
      if (cycle === generation.current && id >= applied.current) setHandoffs(found);
    }
  }, []);

  const bootstrap = useCallback(async () => {
    setError('');
    try {
      const initial = await api<Dashboard>('state');
      if (initial.demo && !initial.user && currentScreen.current !== 'signin' && window.sessionStorage.getItem('campus.signed-out') !== '1') {
        await api('session/demo', post({ role: 'student' }));
      }
      locked.current = false;
      await refresh();
    } catch (failure) {
      locked.current = false;
      setError(errorText(failure));
    }
  }, [refresh]);

  useEffect(() => {
    const closePanel = () => { setPanel(null); setMenu(false); };
    window.addEventListener('popstate', closePanel);
    if (!started.current) { started.current = true; void bootstrap(); }
    return () => window.removeEventListener('popstate', closePanel);
  }, [bootstrap]);

  const userId = state?.user?.id;
  const role = state?.user?.role;
  const firebaseUid = state?.user?.firebaseUid;
  const firebaseSettings = JSON.stringify(state?.config.firebase || null);
  useEffect(() => {
    if (!userId) return;
    const config = JSON.parse(firebaseSettings) as FirebaseWeb | null;
    let stopped = false;
    let connected = false;
    let cloudConnected = false;
    let revision = -1;
    let engine = '';
    let queued: number | undefined;
    let stopCloud: (() => void) | undefined;
    const sync = (next: number, mode = engine) => {
      if (stopped || (next <= revision && mode === engine)) return;
      revision = Math.max(next, revision);
      engine = mode;
      if (queued !== undefined) return;
      queued = window.setTimeout(() => {
        queued = undefined;
        setLiveVersion((value) => value + 1);
        void refresh().catch(() => {});
      }, 70);
    };
    const events = new EventSource('/api/live');
    events.onopen = () => { connected = true; setLive(true); };
    events.onerror = () => { connected = false; setLive(cloudConnected); };
    events.addEventListener('revision', (message: MessageEvent<string>) => {
      const change = JSON.parse(message.data) as { revision: number; engine: string };
      sync(change.revision, change.engine);
    });
    if (config && firebaseUid) {
      void import('./firebase-client.ts').then(({ watchFirestore }) => {
        if (stopped) return;
        stopCloud = watchFirestore(config, firebaseUid, (value) => {
          cloudConnected = true; setLive(true); sync(value);
        }, () => { cloudConnected = false; setLive(connected); });
      }).catch(() => {});
    }
    const fallback = window.setInterval(() => {
      if (!connected) {
        setLiveVersion((value) => value + 1);
        void refresh().catch(() => {});
      }
    }, 5000);
    return () => {
      stopped = true; events.close(); stopCloud?.(); window.clearTimeout(queued); window.clearInterval(fallback); setLive(false);
    };
  }, [userId, firebaseUid, firebaseSettings, refresh]);

  useEffect(() => {
    if (firebaseSettings !== 'null') void import('./firebase-client.ts');
  }, [firebaseSettings]);

  useEffect(() => {
    currentScreen.current = screen;
    if (deskView(screen) || screen === 'overview' || screen === 'finder' || screen === 'handoffs') void refresh().catch((failure) => setError(errorText(failure)));
  }, [screen, refresh]);

  const hasState = state !== null;
  const demo = state?.demo;
  useEffect(() => {
    if (!hasState || switching) return;
    if (role && !canAccessWorkspace(role, screen)) {
      const next = screen === 'signin' ? new URLSearchParams(window.location.search).get('next') : null;
      router.replace(afterSignIn(role, next));
    } else if (!role && !demo && screen !== 'signin') {
      router.replace(signInPath(screen));
    }
  }, [demo, hasState, role, router, screen, switching]);

  useEffect(() => {
    if (!banner) return;
    const timer = window.setTimeout(() => setBanner(''), 4200);
    return () => clearTimeout(timer);
  }, [banner]);

  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: PointerEvent) => { if (!menuRef.current?.contains(event.target as Node)) setMenu(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(false); };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape); };
  }, [menu]);

  async function session(action: 'login' | 'google' | 'demo' | 'logout', payload?: object) {
    if (locked.current) return;
    generation.current++;
    locked.current = true;
    setSwitching(true); setMenu(false); setError(''); setBanner(''); setPanel(null);
    const firebase = state?.config.firebase;
    try {
      if (action === 'logout') {
        await api('session/logout', post());
        if (demo) window.sessionStorage.setItem('campus.signed-out', '1');
        if (firebase) await import('./firebase-client.ts').then(({ logoutGoogle }) => logoutGoogle(firebase)).catch(() => {});
        window.location.replace(workspacePaths.signin);
        return;
      }
      const account = await api<User>(`session/${action}`, post(payload));
      if (demo) window.sessionStorage.removeItem('campus.signed-out');
      const next = screen === 'signin' ? new URLSearchParams(window.location.search).get('next') : null;
      window.location.replace(afterSignIn(account.role, next));
    } catch (failure) {
      if (action === 'google' && firebase) await import('./firebase-client.ts').then(({ logoutGoogle }) => logoutGoogle(firebase)).catch(() => {});
      setError(errorText(failure));
      locked.current = false;
      setSwitching(false);
    }
  }

  async function signInGoogle() {
    if (!state?.config.firebase || switching || locked.current) return;
    setSwitching(true); setError('');
    try {
      const { googleToken } = await import('./firebase-client.ts');
      const idToken = await googleToken(state.config.firebase);
      await session('google', { idToken });
    } catch (failure) {
      const code = (failure as { code?: string }).code;
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        setError(code === 'auth/popup-blocked' ? 'Allow pop-ups for this site and try again.'
          : code === 'auth/unauthorized-domain' ? 'Google sign-in requires an authorized site address. Contact campus support.' : 'Google sign-in could not finish. Try again.');
      }
    } finally { setSwitching(false); }
  }

  function openNotice(id: string) {
    setPanel({ type: 'notice', id });
    void api(`notifications/${id}/read`, post()).then(refresh).catch(() => {});
  }

  const openReport = (kind: Kind) => setPanel({ type: 'form', kind });
  const selectReport = (id: string) => setPanel({ type: 'report', id });
  function saved(report: Report) {
    navigate('reports'); setPanel({ type: 'report', id: report.id });
    setBanner(report.revision > 1 ? 'Report updated. Matching will run again.' : 'Report submitted. Matching has been queued.');
    void refresh().catch((failure) => setError(errorText(failure)));
  }

  if (!state) return <div className="login-layout"><div className="login-card"><Brand />{error ? <><ErrorNote message={error} /><button className="button button-primary" onClick={() => void bootstrap()}>Try again</button></> : <Busy label="Opening the campus workspace…" />}</div></div>;
  if (!state.user) return <SignIn demo={state.demo} config={state.config} error={error} working={switching} login={(values) => void session('login', values)} google={() => void signInGoogle()} demoLogin={(role) => void session('demo', { role })} />;

  const { user } = state;
  if (!canAccessWorkspace(user.role, screen)) return <div className="login-layout"><div className="login-card"><Brand /><Busy label="Opening your dashboard…" /></div></div>;
  const deskSection = deskView(screen);
  const report = panel?.type === 'report' ? state.reports.find((entry) => entry.id === panel.id) : null;
  const notice = panel?.type === 'notice' ? state.notifications.find((entry) => entry.id === panel.id) : null;
  function navItems() {
    return workspaceNav[user.role].filter((value) => value !== 'notifications').map((value) => {
      const label = screens[value];
      const active = screen === value || (value === 'desk' && Boolean(deskSection));
      return <Link key={value} href={workspacePaths[value]} className={`nav-item ${active ? 'nav-active' : ''}`} aria-current={active ? 'page' : undefined} aria-label={label} onClick={() => { setPanel(null); setMenu(false); }}>
        <span>{label}</span></Link>;
    });
  }

  return <div className="shell">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="workspace-header"><div className="workspace-bar">
        <Link href="/" className="brand-button" aria-label="Lost and Found Detective home"><Brand /></Link>
        <nav className="workspace-links" aria-label="Workspace">{navItems()}</nav>
        <div className="top-tools">
          <span className="connection-pill" title={live ? 'Updates are connected' : 'Connecting to live updates'}><i className={`status-dot${live ? '' : ' warming'}`} />{live ? 'Live' : 'Connecting'}</span>
          {state.demo && <span className="demo-indicator"><i /> Demo mode</span>}
          <Link href={workspacePaths.notifications} className="icon-button bell-button" aria-label={`Open notifications${state.stats.unread ? ` (${state.stats.unread} unread)` : ''}`} aria-current={screen === 'notifications' ? 'page' : undefined} onClick={() => { setPanel(null); setMenu(false); }}><Bell size={20} />{state.stats.unread > 0 && <i />}</Link>
          <div className="role-menu" ref={menuRef}>
            <button type="button" className="role-button" aria-expanded={menu} aria-label={state.demo ? 'Switch demo role' : 'Account menu'} onClick={() => setMenu(!menu)} disabled={switching}>
              <Avatar name={user.name} /><span>{roles[user.role]}</span><ChevronDown size={15} /></button>
            {menu && <div className="role-options"><div className="menu-caption">{state.demo ? 'Switch demo role' : <><strong>{user.name}</strong><span>{user.email}</span></>}</div>
              {state.demo && (Object.keys(roles) as Role[]).map((role) => <button type="button" key={role} onClick={() => role === user.role ? setMenu(false) : void session('demo', { role })}>
                {roles[role]}{role === user.role && <Check size={15} />}</button>)}
              <button type="button" className="logout" onClick={() => void session('logout')}><LogOut size={16} /> Sign out</button></div>}
          </div>
        </div>
      </div></header>
      <main className="content page-enter" id="main-content" key={screen}>
        <ErrorNote message={error} />
        {screen === 'overview' && <Overview state={state} openReport={openReport} selectReport={selectReport} openReports={() => navigate('reports')} openNotifications={() => navigate('notifications')} openClaims={() => navigate('claims')} />}
        {screen === 'finder' && <FinderDashboard state={state} create={() => openReport('found')} select={selectReport} view={() => navigate('handoffs')} />}
        {screen === 'reports' && <MyReports reports={state.reports} preferredKind={user.role === 'finder' ? 'found' : 'lost'} openReport={openReport} selectReport={selectReport} />}
        {screen === 'notifications' && <Inbox notices={state.notifications} select={openNotice} />}
        {screen === 'claims' && <Inbox notices={state.notifications.filter((entry) => entry.claim)} select={openNotice} claimsOnly />}
        {screen === 'handoffs' && <FinderHandoffs reports={handoffs} create={() => openReport('found')} select={selectReport} />}
        {deskSection && <DeskWorkspace key={deskSection} view={deskSection} navigate={(view, status) => navigate(deskScreens[view], status)} data={desk} refresh={refresh} notify={setBanner} />}
      </main>
      <footer className="workspace-footer"><div><Link className="landing-text-link" href="/">Lost &amp; Found Detective</Link><Link href="/#how-it-works">How it works</Link><Link href={workspacePaths.dataset}>Data library</Link></div><EngineStatus engine={state.engine} /></footer>
    {panel?.type === 'form' && <ReportForm key={panel.edit?.id || panel.kind} kind={panel.kind} edit={panel.edit} sample={state.sample} onClose={() => setPanel(null)} onSave={saved} />}
    {report && <ReportDetails report={report} liveVersion={liveVersion} onClose={() => setPanel(null)} onEdit={() => setPanel({ type: 'form', kind: report.kind, edit: report })} openNotifications={() => navigate('notifications')} />}
    {notice && <VerifyClaim key={notice.id} notice={notice} onClose={() => setPanel(null)} refresh={refresh} />}
    {banner && <div role="status" className="toast"><span><Check size={16} /></span>{banner}<button type="button" onClick={() => setBanner('')} aria-label="Dismiss message"><X size={16} /></button></div>}
  </div>;
}

function SignIn({ demo, config, error, working, login, google, demoLogin }: { demo: boolean; config: AppConfig; error: string; working: boolean; login: (values: object) => void; google: () => void; demoLogin: (role: Role) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    login({ email: data.get('email'), password: data.get('password') });
  }
  return <div className="landing signin-site">
    <header className="landing-bar"><Link href="/" className="brand-button" aria-label="Lost and Found Detective home"><Brand /></Link><Link className="landing-text-link public-data-link" href={workspacePaths.dataset}>Data library</Link></header>
    <main className="signin-frame landing-main"><section className="signin-form" aria-labelledby="signin-title">
      <div><h1 id="signin-title">Sign in</h1><p>{config.firebase ? 'Use your Google account to report an item or open your campus workspace.' : 'Open your campus lost and found workspace.'}</p></div>
    {config.firebase && <button type="button" className="button button-outline google-button" disabled={working} onClick={google}><img src="/google-signin.svg" width="18" height="18" alt="" />{working ? 'Signing in…' : 'Continue with Google'}</button>}
    {config.firebase?.emulator && <p className="field-help">Local sign-in testing is active.</p>}
    {config.passwordLogin && <form className="form-stack" onSubmit={submit}><label className="field">Email<input type="email" name="email" autoComplete="username" required /></label>
      <label className="field">Password<input type="password" name="password" autoComplete="current-password" required /></label>
      <button type="submit" disabled={working} className="button button-primary">{working ? 'Signing in…' : 'Sign in'}</button></form>}
    <ErrorNote message={error} />
    {demo && <div className="demo-login"><strong><ShieldCheck size={16} /> Demo accounts</strong><div>{(Object.keys(roles) as Role[]).map((role) => <button key={role} type="button" disabled={working} className="button button-soft button-small" onClick={() => demoLogin(role)}>{roles[role]}</button>)}</div></div>}
    </section><div className="signin-photo" aria-hidden="true"><img src="/campus-library.webp" alt="" /></div></main>
  </div>;
}
