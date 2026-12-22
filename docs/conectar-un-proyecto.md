# Conectar un proyecto

El monitor muestra los datos de seguridad de un backend si ese backend expone unas pocas rutas HTTP. Puede estar escrito en cualquier lenguaje.

## 1. Declararlo en el monitor

```env
MONITORED_PROJECTS=tienda=Tienda Online
TIENDA_API_URL=https://api.example.com/api
TIENDA_MONITOR_KEY=una-clave-larga-y-aleatoria
```

El id (`tienda`) define el nombre de las variables. En ids con guiones, el guion pasa a ser `_`: `mi-api` usa `MI_API_API_URL`.

## 2. Exponer las rutas en el backend

El monitor envía la clave en la cabecera `x-monitor-key`. El backend debe compararla con la suya y responder `401` si no coincide.

| Ruta | Para qué se usa |
| --- | --- |
| `GET /security/access-logs` | Eventos, del más nuevo al más viejo, y resumen de 24 horas |
| `GET /security/ip-summary` | Totales por IP |
| `GET /security/country-summary` | Totales por país |
| `GET /security/ip-blocks` | IPs bloqueadas |
| `POST /security/ip-blocks` | Bloquear una IP: `ipAddress`, `reason`, `blockedBy`, `durationHours` |
| `DELETE /security/ip-blocks/:ip` | Desbloquear una IP |

El bloqueo lo aplica el backend. El monitor solo lo pide.

### Parámetros de `access-logs`

`page` (desde 0), `pageSize`, `onlyPublic`, `statusGroup` (`ERRORS`, `4XX` o `5XX`), `countryCode`, `search` y `skipSummary`.

### Respuesta

```json
{
  "data": [
    {
      "id": 1042,
      "source": "api",
      "eventType": "LOGIN_FAILED",
      "ipAddress": "203.0.113.17",
      "isPrivateIp": false,
      "countryCode": "NL",
      "method": "POST",
      "path": "/api/auth/login",
      "statusCode": 401,
      "usernameAttempted": "admin",
      "createdAt": "2026-12-01T10:15:00.000Z"
    }
  ],
  "total": 1,
  "summary": { "failedLogins24h": 1, "errors5xx24h": 0 }
}
```

Los campos completos de cada respuesta están en [`web/src/types/monitor.ts`](../web/src/types/monitor.ts), en los tipos que empiezan con `Remote` y en `IpBlockItem`.
