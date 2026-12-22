/**
 * Proyectos con backend propio que el monitor consulta (`/security/*`).
 *
 * Se declaran en MONITORED_PROJECTS con el formato `id=Nombre visible;otro-id=Otro nombre`.
 * Cada id define sus variables: `tienda` usa TIENDA_API_URL, TIENDA_MONITOR_KEY y TIENDA_DB_URL.
 */
export interface MonitoredProjectConfig {
  id: string;
  label: string;
  apiUrl: string;
  monitorKey: string;
  dbUrl: string;
  apiUrlEnvVar: string;
  monitorKeyEnvVar: string;
}

/** Lo usa el monitor para el access log de Traefik. */
const RESERVED_IDS = new Set(['edge']);

export const envPrefixForProject = (id: string): string =>
  id.toUpperCase().replace(/[^A-Z0-9]+/g, '_');

export function parseMonitoredProjects(
  env: Record<string, string | undefined> = process.env,
): MonitoredProjectConfig[] {
  const projects = new Map<string, MonitoredProjectConfig>();

  for (const entry of String(env.MONITORED_PROJECTS || '').split(/[;\n]+/)) {
    const [rawId, ...rawLabel] = entry.split('=');
    const id = rawId.trim().toLowerCase();
    if (!id) continue;
    if (!/^[a-z][a-z0-9-]*$/.test(id) || RESERVED_IDS.has(id)) {
      console.warn(
        `[VPS Monitor] MONITORED_PROJECTS: se ignora "${id}". Usá letras, números y guiones; "edge" está reservado.`,
      );
      continue;
    }

    const prefix = envPrefixForProject(id);
    const apiUrlEnvVar = `${prefix}_API_URL`;
    const monitorKeyEnvVar = `${prefix}_MONITOR_KEY`;
    projects.set(id, {
      id,
      label: rawLabel.join('=').trim() || id,
      apiUrl: String(env[apiUrlEnvVar] || '').trim().replace(/\/+$/, ''),
      monitorKey: String(env[monitorKeyEnvVar] || '').trim(),
      dbUrl: String(env[`${prefix}_DB_URL`] || '').trim(),
      apiUrlEnvVar,
      monitorKeyEnvVar,
    });
  }

  return Array.from(projects.values());
}
