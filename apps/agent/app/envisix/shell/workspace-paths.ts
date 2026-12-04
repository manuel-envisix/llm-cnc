/** The workspace pages of the Envisix machine UI (ADR-0011). */
export const WORKSPACE_PAGES = [
  { path: "/prepare", label: "Prepare" },
  { path: "/operate", label: "Operate" },
  { path: "/jobs", label: "Jobs" },
  { path: "/cam", label: "CAM" },
  { path: "/tools", label: "Tools" },
] as const;

/** `/manual` has its own route but no navigation entry; it opens from the position panel. */
const WORKSPACE_ROUTES = [...WORKSPACE_PAGES.map((p) => p.path), "/manual"] as readonly string[];

export type WorkspacePage = "prepare" | "operate" | "manual" | "jobs" | "cam" | "tools";

export function isWorkspacePathname(pathname: string): boolean {
  return WORKSPACE_ROUTES.includes(pathname.replace(/\/$/, "") || "/");
}
