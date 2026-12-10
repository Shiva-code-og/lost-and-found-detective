import type { ReactNode } from 'react';
import { isVercel } from '../../server/settings.ts';
import { Workspace } from '../workspace.tsx';

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <>{children}{!isVercel() && <Workspace />}</>;
}
