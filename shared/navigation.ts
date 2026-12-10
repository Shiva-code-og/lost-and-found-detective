import type { Role } from './catalog.ts';

export const workspacePaths = {
  signin: '/sign-in', overview: '/dashboard', reports: '/reports', notifications: '/notifications',
  claims: '/claims', finder: '/finder', handoffs: '/handoffs', dataset: '/open-data', desk: '/desk',
  deskInventory: '/desk/inventory', deskMatches: '/desk/matches', deskClaims: '/desk/claims',
} as const;

export type WorkspaceScreen = keyof typeof workspacePaths;
export type DeskView = 'overview' | 'inventory' | 'matches' | 'claims';

const paths = Object.entries(workspacePaths) as [WorkspaceScreen, string][];

export function workspaceScreen(pathname: string) {
  return paths.find(([, path]) => path === pathname)?.[0];
}

export const deskScreens: Record<DeskView, WorkspaceScreen> = {
  overview: 'desk', inventory: 'deskInventory', matches: 'deskMatches', claims: 'deskClaims',
};

export function deskView(screen: WorkspaceScreen): DeskView | undefined {
  return (Object.keys(deskScreens) as DeskView[]).find((view) => deskScreens[view] === screen);
}

export const workspaceNav = {
  student: ['overview', 'reports', 'notifications', 'claims', 'dataset'],
  finder: ['finder', 'reports', 'handoffs', 'notifications', 'dataset'],
  staff: ['desk', 'reports', 'notifications', 'dataset'],
} as const satisfies Record<Role, readonly WorkspaceScreen[]>;

export function workspaceHome(role: Role) {
  return workspaceNav[role][0];
}

export function canAccessWorkspace(role: Role, screen: WorkspaceScreen) {
  const links: readonly WorkspaceScreen[] = workspaceNav[role];
  return links.includes(screen) || (role === 'staff' && Boolean(deskView(screen)));
}

export function signInPath(screen: WorkspaceScreen) {
  return `${workspacePaths.signin}?next=${encodeURIComponent(workspacePaths[screen])}`;
}

export function afterSignIn(role: Role, requestedPath: string | null | undefined) {
  const requested = requestedPath ? workspaceScreen(requestedPath) : undefined;
  const allowed = requested && requested !== 'dataset' && canAccessWorkspace(role, requested);
  return workspacePaths[allowed ? requested : workspaceHome(role)];
}
