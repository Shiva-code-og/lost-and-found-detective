import type { ReactNode } from 'react';
import { Workspace } from '../workspace.tsx';

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <>{children}<Workspace /></>;
}
