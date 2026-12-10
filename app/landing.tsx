'use client';

import { useEffect } from 'react';
import { workspacePaths, type WorkspaceScreen } from '../shared/navigation.ts';

const legacy: Record<string, WorkspaceScreen> = {
  '#overview': 'overview', '#reports': 'reports', '#notifications': 'notifications', '#dataset': 'dataset', '#desk': 'desk',
};

export function LegacyWorkspaceLink() {
  useEffect(() => {
    const previous = window.location.hash;
    if (Object.hasOwn(legacy, previous)) window.location.replace(workspacePaths[legacy[previous]]);
  }, []);
  return null;
}
