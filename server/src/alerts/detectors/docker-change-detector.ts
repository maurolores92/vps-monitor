import {
  getContainerServiceKey,
  isBuildHelperContainer,
  type ContainerMetricDto,
} from '../../docker/docker-stats.util';
import { readJsonFile, writeJsonFile } from '../alert-state-store';
import type { DetectedAlert } from './remote-auth-detector';

/**
 * Detecta cambios de seguridad en Docker:
 * - contenedor nuevo que no creó Coolify (alguien levantó algo a mano),
 * - contenedor privilegiado (acceso total al host),
 * - puertos publicados en 0.0.0.0 fuera de la lista permitida.
 * Cada hallazgo se alerta una sola vez por servicio (no por contenedor): Coolify
 * crea un contenedor con ID nuevo en cada redeploy, y eso no es un hallazgo nuevo.
 * Un hallazgo que deja de verse durante FINDING_TTL_MS se olvida, así que si
 * vuelve a aparecer más adelante se avisa de nuevo.
 */
const FINDING_TTL_MS = 24 * 60 * 60 * 1000;
/** Cada cuánto se persiste el "visto por última vez" de un hallazgo ya conocido. */
const LAST_SEEN_PERSIST_MS = 60 * 60 * 1000;

export class DockerChangeDetector {
  private baselineReady = false;
  private seenIds = new Set<string>();
  /** hallazgo (`servicio|tipo`) -> último momento en que se vio (ms). */
  private alertedFindings = new Map<string, number>();
  private findingsDirty = false;
  private now = 0;

  /** `stateFile` evita repetir los mismos hallazgos tras reiniciar el monitor. */
  constructor(
    private readonly allowedPublicPorts: string[],
    private readonly stateFile: string | null = null,
    private readonly clock: () => number = Date.now,
  ) {
    const stored = stateFile ? readJsonFile<unknown>(stateFile, {}) : {};
    // El formato viejo (array de `containerId|hallazgo`) se descarta: estaba atado a IDs de contenedor.
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      for (const [key, seen] of Object.entries(stored as Record<string, unknown>)) {
        if (typeof seen === 'number' && Number.isFinite(seen)) this.alertedFindings.set(key, seen);
      }
    }
  }

  evaluate(containers: ContainerMetricDto[]): DetectedAlert[] {
    this.now = this.clock();
    const alerts: DetectedAlert[] = [];
    const currentIds = new Set<string>();

    for (const c of containers) {
      currentIds.add(c.id);
      if (isBuildHelperContainer(c.name)) continue;

      const isNew = this.baselineReady && !this.seenIds.has(c.id);
      this.seenIds.add(c.id);

      if (isNew && c.managedByCoolify === false) {
        alerts.push(this.buildUnmanagedAlert(c));
      }
      const privileged = this.buildPrivilegedAlert(c);
      if (privileged) alerts.push(privileged);
      alerts.push(...this.buildPublicPortAlerts(c));
    }

    for (const id of this.seenIds) {
      if (!currentIds.has(id)) this.seenIds.delete(id);
    }
    for (const [finding, seen] of this.alertedFindings) {
      if (this.now - seen < FINDING_TTL_MS) continue;
      this.alertedFindings.delete(finding);
      this.findingsDirty = true;
    }
    if (this.findingsDirty && this.stateFile) {
      writeJsonFile(this.stateFile, Object.fromEntries(this.alertedFindings));
    }
    this.findingsDirty = false;

    this.baselineReady = true;
    return alerts;
  }

  /** true la primera vez que se ve el hallazgo en el servicio; después solo refresca su "visto". */
  private once(c: ContainerMetricDto, finding: string): boolean {
    const key = `${getContainerServiceKey(c.name)}|${finding}`;
    const seen = this.alertedFindings.get(key);
    if (seen === undefined || this.now - seen >= LAST_SEEN_PERSIST_MS) this.findingsDirty = true;
    this.alertedFindings.set(key, this.now);
    return seen === undefined;
  }

  private buildUnmanagedAlert(c: ContainerMetricDto): DetectedAlert {
    return {
      key: `docker-unmanaged:${getContainerServiceKey(c.name)}`,
      severity: 'warning',
      title: `Contenedor nuevo fuera de Coolify (${c.project})`,
      message: [
        `🐳 *Se levantó un contenedor que no administra Coolify*`,
        `• *Nombre:* ${c.displayName || c.name}`,
        `• *Imagen:* ${c.image}`,
        `• *Estado:* ${c.status}`,
        `⚠️ *Revisar:* si no lo creaste vos, puede ser un acceso indebido al servidor.`,
      ].join('\n'),
    };
  }

  private buildPrivilegedAlert(c: ContainerMetricDto): DetectedAlert | null {
    if (c.privileged !== true || !this.once(c, 'privileged')) return null;
    return {
      key: `docker-privileged:${getContainerServiceKey(c.name)}`,
      severity: 'critical',
      title: `Contenedor privilegiado (${c.project})`,
      message: [
        `🚨 *Contenedor corriendo en modo privilegiado*`,
        `• *Nombre:* ${c.displayName || c.name}`,
        `• *Imagen:* ${c.image}`,
        `🚨 *CUIDADO:* un contenedor privilegiado tiene acceso total al host. Verificar si es necesario.`,
      ].join('\n'),
    };
  }

  private buildPublicPortAlerts(c: ContainerMetricDto): DetectedAlert[] {
    const exposed = (c.publicPorts || []).filter(
      (p) => !this.allowedPublicPorts.includes(p) && this.once(c, `port:${p}`),
    );
    if (exposed.length === 0) return [];
    return [
      {
        key: `docker-public-port:${getContainerServiceKey(c.name)}:${exposed.join(',')}`,
        severity: 'warning',
        title: `Puerto expuesto a Internet (${c.project})`,
        message: [
          `🔓 *Contenedor con puertos publicados en todas las interfaces (0.0.0.0)*`,
          `• *Nombre:* ${c.displayName || c.name}`,
          `• *Puertos:* ${exposed.join(', ')}`,
          `⚠️ *Revisar:* si no necesita acceso directo, publicarlo solo en 127.0.0.1 o detrás de Traefik.`,
        ].join('\n'),
      },
    ];
  }
}
