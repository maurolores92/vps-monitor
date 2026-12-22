export interface BatchedAlert {
  groupKey: string;
  source: string;
  ip: string;
  title: string;
  message: string;
  severity: string;
}

export interface CombinedDispatch {
  message: string;
  items: BatchedAlert[];
}

const SEVERITY_RANK: Record<string, number> = { critical: 3, warning: 2, info: 1 };

/**
 * Junta las alertas de una misma IP disparadas en un ciclo de polling para
 * mandar un único WhatsApp ("IP X: fuerza bruta + escaneo + 5xx") en lugar de
 * varios mensajes sueltos.
 */
export class AlertDispatchBatcher {
  private groups = new Map<string, BatchedAlert[]>();

  add(alert: BatchedAlert) {
    const list = this.groups.get(alert.groupKey) || [];
    list.push(alert);
    this.groups.set(alert.groupKey, list);
  }

  get size() {
    return this.groups.size;
  }

  drain(): CombinedDispatch[] {
    const result: CombinedDispatch[] = [];
    for (const items of this.groups.values()) {
      result.push({ items, message: buildCombinedMessage(items) });
    }
    this.groups.clear();
    return result;
  }
}

export const buildCombinedMessage = (items: BatchedAlert[]): string => {
  if (items.length === 1) return items[0].message;

  const worst = items.reduce(
    (acc, i) => ((SEVERITY_RANK[i.severity] || 0) > (SEVERITY_RANK[acc] || 0) ? i.severity : acc),
    'info',
  );
  const icon = worst === 'critical' ? '🚨' : '⚠️';
  const first = items[0];

  return [
    `${icon} *Actividad sospechosa combinada desde ${first.ip} (${first.source})*`,
    `• *Detecciones (${items.length}):* ${items.map((i) => i.title).join(' + ')}`,
    '',
    ...items.map((i) => i.message),
  ].join('\n');
};
