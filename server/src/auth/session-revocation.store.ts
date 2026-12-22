import path from 'node:path';
import { readJsonFile, writeJsonFile } from '../alerts/alert-state-store';

interface SessionState {
  /** Tokens con `iat` anterior a este instante (segundos) quedan invalidados. */
  validAfterSec: number;
}

/**
 * Permite "cerrar todas las sesiones": invalida cualquier JWT emitido antes
 * del momento de la revocación (persistido para sobrevivir reinicios).
 */
export class SessionRevocationStore {
  private readonly filePath: string;
  private state: SessionState;

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, 'auth-sessions.json');
    this.state = readJsonFile<SessionState>(this.filePath, { validAfterSec: 0 });
  }

  isTokenRevoked(issuedAtSec: number | undefined): boolean {
    if (!issuedAtSec) return this.state.validAfterSec > 0;
    return issuedAtSec < this.state.validAfterSec;
  }

  revokeAll(nowMs = Date.now()): number {
    this.state = { validAfterSec: Math.floor(nowMs / 1000) };
    writeJsonFile(this.filePath, this.state);
    return this.state.validAfterSec;
  }
}
