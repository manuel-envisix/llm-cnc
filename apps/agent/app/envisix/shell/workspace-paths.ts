/** The workspace pages of the Envisix machine UI (ADR-0011). */
export const WORKSPACE_PAGES = [
  { path: '/prepare', page: 'prepare', label: 'Prepare' },
  { path: '/operate', page: 'operate', label: 'Operate' },
  { path: '/jobs', page: 'jobs', label: 'Jobs' },
  { path: '/cam', page: 'cam', label: 'CAM' },
  { path: '/workshop', page: 'tools', label: 'Tools' },
  { path: '/machine', page: 'machine', label: 'Machine' },
] as const;

export type WorkspacePage =
  | 'prepare'
  | 'operate'
  | 'manual'
  | 'jobs'
  | 'cam'
  | 'tools'
  | 'machine';

/** `/manual` has its own route but no navigation entry; it opens from the position panel. */
const ROUTES: Record<string, WorkspacePage> = {
  '/prepare': 'prepare',
  '/operate': 'operate',
  '/manual': 'manual',
  '/jobs': 'jobs',
  '/cam': 'cam',
  '/workshop': 'tools',
  '/machine': 'machine',
};

function clean(pathname: string): string {
  return pathname.replace(/\/$/, '') || '/';
}

export function isWorkspacePathname(pathname: string): boolean {
  return clean(pathname) in ROUTES;
}

export function pageOfPath(pathname: string): WorkspacePage | null {
  return ROUTES[clean(pathname)] ?? null;
}

/** The framework reserves /tools for its legacy extension redirect, so the Tools page lives at /workshop. */
export function pathOfPage(page: WorkspacePage): string {
  return page === "tools" ? "/workshop" : `/${page}`;
}
