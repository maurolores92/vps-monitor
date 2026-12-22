export type ThreatLevel = 'low' | 'warning' | 'critical';

export interface SecurityHitClassification {
  dangerous: boolean;
  immediateAlert: boolean;
  /** Payload activo (SQLi, traversal, RCE/XSS) — siempre relevante aunque responda 4xx. */
  activeInjection: boolean;
  reasons: string[];
}

/**
 * Un sondeo pasivo (.env, .git, wp-login, phpmyadmin...) que el servidor rechazó con 4xx
 * no expuso nada: es ruido de scanners. Solo importa si respondió 2xx/3xx/5xx o estado desconocido.
 */
export function isRejectedStatus(statusCode?: number | null): boolean {
  const status = Number(statusCode || 0);
  return status >= 400 && status < 500;
}

/** ¿Este hit merece notificación externa (WhatsApp) y no solo quedar en el log? */
export function isNotifiableSecurityHit(params: {
  path?: string | null;
  details?: string | null;
  statusCode?: number | null;
}): boolean {
  const hit = classifySecurityHit(params);
  if (!hit.dangerous) return false;
  if (hit.activeInjection) return true;
  return !isRejectedStatus(params.statusCode);
}

export interface ThreatSummaryResult {
  level: ThreatLevel;
  dangerous: boolean;
  reasons: string[];
}

const HOSTING_ISP_PATTERNS = [
  'digitalocean',
  'amazon',
  'aws',
  'hetzner',
  'ovh',
  'linode',
  'akamai connected cloud',
  'vultr',
  'contabo',
  'choopa',
  'm247',
  'alibaba',
  'tencent',
  'oracle cloud',
  'google cloud',
  'leaseweb',
  'serverius',
  'frantech',
  'scaleway',
  'upcloud',
  'tor exit',
];

const CRITICAL_APP_ROUTE_PREFIXES = [
  '/api/auth',
  '/auth',
  '/login',
  '/api/users',
  '/api/roles',
  '/api/admin',
  '/admin',
  '/api/payments',
  '/api/checkout',
  '/api/webhook',
  '/api/orders',
  '/api/order-notes',
];

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function isCloudOrHostingIsp(ispOrg?: string | null): boolean {
  const isp = String(ispOrg || '').trim().toLowerCase();
  if (!isp) return false;
  return HOSTING_ISP_PATTERNS.some((pattern) => isp.includes(pattern));
}

export function isCriticalAppPath(rawPath?: string | null): boolean {
  const clean = String(rawPath || '')
    .trim()
    .split('?')[0]
    .toLowerCase();
  if (!clean) return false;
  return CRITICAL_APP_ROUTE_PREFIXES.some(
    (prefix) => clean === prefix || clean.startsWith(`${prefix}/`),
  );
}

export function classifySecurityHit(params: {
  path?: string | null;
  details?: string | null;
  statusCode?: number | null;
}): SecurityHitClassification {
  const rawPath = String(params.path || '');
  const decodedPath = safeDecode(rawPath);
  const combined = `${decodedPath} ${rawPath} ${String(params.details || '')}`.toLowerCase();
  const status = Number(params.statusCode || 0);

  const reasons: string[] = [];
  let hasActiveInjection = false;
  let hasSensitiveProbe = false;
  let hasCmsExploitProbe = false;

  if (
    /(union\s+(all\s+)?select|information_schema|pg_sleep\s*\(|waitfor\s+delay|xp_cmdshell|'\s*or\s+1\s*=\s*1|'\s*or\s*'1'\s*=\s*'1|benchmark\s*\()/i.test(
      combined,
    )
  ) {
    hasActiveInjection = true;
    reasons.push('Posible intento de SQL Injection');
  }

  if (
    /(\.\.\/|\.\.\\|%2e%2e|\/etc\/passwd|\/etc\/shadow|win\.ini|boot\.ini)/i.test(
      combined,
    )
  ) {
    hasActiveInjection = true;
    reasons.push('Intento de Path Traversal / lectura de archivos');
  }

  if (
    /(\$\{jndi:|<\s*script\b|javascript:|;\s*(wget|curl|bash|sh)\b|\|\s*cat\s)/i.test(
      combined,
    )
  ) {
    hasActiveInjection = true;
    reasons.push('Payload sospechoso de RCE / XSS');
  }

  if (
    /(\/\.env\b|\/\.git(\/|$)|\/\.aws\/|\/\.ssh\/|wp-config\.php|phpinfo|database\.yml|\.(sql|bak|tar\.gz|dump)\b)/i.test(
      combined,
    )
  ) {
    hasSensitiveProbe = true;
    reasons.push('Intento de acceso a credenciales / backups (.env, .git, .sql)');
  }

  if (
    /(\/wp-login\.php|\/wp-admin|\/xmlrpc\.php|\/phpmyadmin|\/pma\b|\/adminer|\/vendor\/phpunit|\/cgi-bin\/|\/actuator\b)/i.test(
      combined,
    )
  ) {
    hasCmsExploitProbe = true;
    reasons.push('Escaneo de paneles o exploits conocidos (WordPress/PHP/Actuator)');
  }

  const dangerous = hasActiveInjection || hasSensitiveProbe || hasCmsExploitProbe;
  const immediateAlert =
    hasActiveInjection ||
    hasSensitiveProbe ||
    (hasCmsExploitProbe && (status === 200 || status >= 500));

  return {
    dangerous,
    immediateAlert,
    activeInjection: hasActiveInjection,
    reasons,
  };
}

export function assessCountryAlertThreat(params: {
  loginSuccessCount?: number | null;
  loginFailedCount?: number | null;
  serverErrorCount?: number | null;
  apiRejectedCount?: number | null;
  clientErrorCount?: number | null;
  ispOrg?: string | null;
  recentPaths?: string[];
  /** Si se informa, los sondeos pasivos rechazados con 4xx no cuentan como amenaza. */
  recentHits?: Array<{ path?: string | null; statusCode?: number | null }>;
}): ThreatSummaryResult {
  const loginOk = Number(params.loginSuccessCount || 0);
  const loginFailed = Number(params.loginFailedCount || 0);
  const serverErr = Number(params.serverErrorCount || 0);
  const apiRejected = Number(params.apiRejectedCount || 0);

  if (loginOk > 0) {
    return {
      level: 'critical',
      dangerous: true,
      reasons: [
        `${loginOk} inicio(s) de sesión EXITOSO(S) desde el exterior — verificar si es usuario autorizado o cuenta comprometida`,
      ],
    };
  }

  let blockedProbe = null as string | null;
  const dangerousPaths = params.recentHits
    ? params.recentHits
        .filter((h) => {
          if (!classifySecurityHit({ path: h.path }).dangerous) return false;
          if (isNotifiableSecurityHit(h)) return true;
          blockedProbe = blockedProbe || `${h.path} → ${h.statusCode}`;
          return false;
        })
        .map((h) => String(h.path))
    : (params.recentPaths || []).filter(
        (p) => classifySecurityHit({ path: p }).dangerous,
      );
  if (
    loginFailed > 0 ||
    serverErr > 0 ||
    apiRejected >= 3 ||
    dangerousPaths.length > 0
  ) {
    const reasons: string[] = [];
    if (loginFailed > 0) reasons.push(`${loginFailed} intentos de login fallidos`);
    if (serverErr > 0) reasons.push(`${serverErr} errores 5xx provocados`);
    if (apiRejected >= 3) reasons.push(`${apiRejected} rechazos de permisos/API`);
    if (dangerousPaths.length > 0) reasons.push(`rutas de ataque (${dangerousPaths[0]})`);
    if (isCloudOrHostingIsp(params.ispOrg)) reasons.push(`ISP de datacenter (${params.ispOrg})`);
    return {
      level: 'critical',
      dangerous: true,
      reasons,
    };
  }

  return {
    level: 'low',
    dangerous: false,
    reasons: [
      blockedProbe
        ? `Riesgo bajo (sondeo de scanner rechazado: ${blockedProbe}, sin inicios de sesión)`
        : isCloudOrHostingIsp(params.ispOrg)
          ? 'Riesgo bajo (bot/crawler en nube sin logins ni payloads peligrosos)'
          : 'Riesgo bajo (visita/404 aislado sin inicios de sesión)',
    ],
  };
}

export function assess4xxBurstThreat(params: {
  paths: string[];
  codes: number[];
  countryCode?: string | null;
  allowedCountries: string[];
  ispOrg?: string | null;
}): ThreatSummaryResult {
  const reasons = new Set<string>();
  let dangerous = false;

  for (const p of params.paths) {
    const hit = classifySecurityHit({ path: p });
    if (hit.dangerous) {
      dangerous = true;
      hit.reasons.forEach((r) => reasons.add(r));
    }
    if (isCriticalAppPath(p)) {
      dangerous = true;
      reasons.add(`ataque sobre ruta sensible (${p})`);
    }
  }

  const has403 = params.codes.includes(403);
  const has401 = params.codes.includes(401);
  if (has403) {
    dangerous = true;
    reasons.add('múltiples 403 Forbidden (acceso sin permisos)');
  }

  const cc = String(params.countryCode || '').trim().toUpperCase();
  const isForeign = /^[A-Z]{2}$/.test(cc) && !params.allowedCountries.includes(cc);
  const isCloud = isCloudOrHostingIsp(params.ispOrg);
  if (has401 && (isForeign || isCloud)) {
    dangerous = true;
    reasons.add(`múltiples 401 desde ${isForeign ? cc : params.ispOrg}`);
  }

  if (dangerous) {
    return {
      level: 'critical',
      dangerous: true,
      reasons: Array.from(reasons),
    };
  }

  return {
    level: 'low',
    dangerous: false,
    reasons: ['Riesgo bajo (ráfaga de 404 genéricos de crawler/bot sin rutas de explotación)'],
  };
}
