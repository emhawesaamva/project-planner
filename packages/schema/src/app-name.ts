// OWN-D15: the application is "Project Planner", one name everywhere (HTML title, header, sign-in text, MCP, OpenAPI, guide). It is the only place the literal
// is written. Dependency-free (no zod), so the web app and the build take it from the same place (`@pp/schema/app-name` for the browser, the package root for Node).
// The installation name (for example the team that runs this copy) is DATA: the setting `installationName`, never a constant.
export const APP_NAME = 'Project Planner';

/** "Project Planner", or "Project Planner · <installation name>" when the setting holds one (blank counts as none). */
export function appTitleWith(installationName: string | null | undefined): string {
  const name = installationName?.trim();
  return name ? `${APP_NAME} \u00b7 ${name}` : APP_NAME;
}
