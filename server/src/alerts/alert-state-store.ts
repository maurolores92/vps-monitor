import fs from 'node:fs';
import path from 'node:path';
import { errorMessage } from '../shared/errors';

export interface PersistedAlertState<TEvent> {
  history: TEvent[];
  activeIncidents: string[];
  meta: Record<string, string>;
}

const SAVE_DEBOUNCE_MS = 1500;

/**
 * Guarda historial de alertas e incidentes activos en disco para que
 * sobrevivan a reinicios/redeploys del monitor. Escritura atómica y diferida.
 */
export class AlertStateStore<TEvent> {
  private readonly filePath: string;
  private saveTimer: NodeJS.Timeout | null = null;
  private pending: PersistedAlertState<TEvent> | null = null;

  constructor(dataDir: string, fileName = 'alerts-state.json') {
    this.filePath = path.join(dataDir, fileName);
  }

  load(): PersistedAlertState<TEvent> {
    const empty: PersistedAlertState<TEvent> = { history: [], activeIncidents: [], meta: {} };
    try {
      if (!fs.existsSync(this.filePath)) return empty;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return {
        history: Array.isArray(parsed?.history) ? parsed.history : [],
        activeIncidents: Array.isArray(parsed?.activeIncidents)
          ? parsed.activeIncidents.map(String)
          : [],
        meta: parsed?.meta && typeof parsed.meta === 'object' ? parsed.meta : {},
      };
    } catch (err) {
      console.warn(`[Alerts] No se pudo leer ${this.filePath}: ${errorMessage(err)}`);
      return empty;
    }
  }

  scheduleSave(state: PersistedAlertState<TEvent>) {
    this.pending = state;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flush(), SAVE_DEBOUNCE_MS);
    this.saveTimer.unref?.();
  }

  flush() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.pending) return;
    const state = this.pending;
    this.pending = null;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.warn(`[Alerts] No se pudo guardar ${this.filePath}: ${errorMessage(err)}`);
    }
  }
}

/** Lectura/escritura simple de un JSON en el directorio de datos. */
export const readJsonFile = <T>(filePath: string, fallback: T): T => {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
};

export const writeJsonFile = (filePath: string, value: unknown) => {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8');
  } catch (err) {
    console.warn(`[Monitor] No se pudo guardar ${filePath}: ${errorMessage(err)}`);
  }
};
