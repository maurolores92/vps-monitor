# VPS Monitor

Panel para vigilar un servidor con Docker: consumo de cada contenedor, bases PostgreSQL, intentos de ataque a tus aplicaciones y alertas por WhatsApp.

Lo hice para tener en un solo lugar lo que antes miraba por separado: si algo se cayó, si alguien está probando contraseñas y qué proyecto está usando la memoria.

**[Ver la demo](https://vps-monitor-livid.vercel.app)**: funciona con datos inventados y el usuario ya viene cargado.

![Pantalla principal con el estado del servidor](docs/comando.png)

## Qué hace

- **Contenedores:** CPU, memoria, red y disco en tiempo real, agrupados por proyecto, con historial de 24 horas.
- **Seguridad:** muestra logins fallidos, escaneos de rutas y errores por IP y país. Permite bloquear una IP desde el panel.
- **Traefik:** lee su registro de accesos para ver ataques a sitios que no tienen un backend conectado.
- **Bases de datos:** conexiones, consultas lentas, bloqueos y conexiones desde IPs públicas.
- **Alertas:** caídas, reinicios, fuerza bruta, certificados por vencer, puertos expuestos y contenedores nuevos o con privilegios. Agrupa las repetidas y recuerda lo ya avisado.
- **Resumen diario** por WhatsApp.

| Seguridad | Topología |
| --- | --- |
| ![Mapa con el origen de los ataques](docs/seguridad.png) | ![Dominios, contenedores y bases conectados](docs/topologia.png) |
| **Incidentes** | **Bases de datos** |
| ![Lista de incidentes y alertas](docs/incidentes.png) | ![Conexiones y consultas de PostgreSQL](docs/bases.png) |

Los datos de las capturas son inventados.

## Probarlo sin servidor

El modo demo funciona entero en el navegador, sin Docker ni base de datos. Necesitás Node.js 26 y pnpm.

```bash
cd web
pnpm install
pnpm dev:demo
```

Abrí http://localhost:3050 y entrá con el usuario y la clave ya cargados.

## Desarrollo

Copiá `.env.example` como `.env` en la raíz y completá `MONITOR_ADMIN_USER` y `MONITOR_ADMIN_PASSWORD`. Después, en dos terminales:

```bash
cd server && pnpm install && pnpm dev
```

```bash
cd web && pnpm install && pnpm dev
```

El panel queda en http://localhost:3050 y la API en el puerto 5050. Si no encuentra Docker, muestra las métricas del equipo local.

## Instalarlo en un servidor

```bash
cp .env.example .env   # completá los valores
docker compose up -d --build
```

El puerto 5050 queda abierto solo dentro del servidor. Para entrar desde afuera, poné delante un proxy con HTTPS, como Traefik, Caddy o Nginx, y cambiá `CORS_ORIGIN` por tu dominio.

También funciona en Coolify con el `Dockerfile` de la raíz: puerto 5050 y el socket de Docker como volumen.

### Conectar tus proyectos

Las métricas de los contenedores aparecen solas. Para ver los datos de seguridad de un backend, declaralo en `MONITORED_PROJECTS` y agregale unas rutas: [cómo conectar un proyecto](docs/conectar-un-proyecto.md).

Todas las variables están explicadas en [`.env.example`](.env.example).

## Cómo funciona

```
Navegador ── HTTP y WebSocket ── Servidor (Express + Socket.IO)
                                   ├─ API de Docker      métricas y registro de Traefik
                                   ├─ PostgreSQL         conexiones y consultas activas
                                   ├─ Tus backends       /security/* con una clave
                                   └─ WhatsApp           envío de alertas
```

| Carpeta | Contenido |
| --- | --- |
| `server/src/docker`, `metrics` | Lectura de contenedores e historial |
| `server/src/alerts` | Reglas, detectores y agrupación de alertas |
| `server/src/remote`, `edge` | Datos de los backends y de Traefik |
| `server/src/auth` | Sesiones, segundo factor y restricción por IP |
| `web/src/components` | Pantallas del panel |
| `web/src/demo` | Servidor simulado del modo demo |

Usa TypeScript, React 19, Material UI, Recharts y Vite en el panel, y Node.js con Express 5 en el servidor.

## Seguridad

- El login tiene límite de intentos, segundo factor opcional y restricción opcional por IP. Se pueden cerrar todas las sesiones a la vez.
- Sin `MONITOR_JWT_SECRET`, el servidor genera uno al arrancar en lugar de usar un valor conocido.
- **El socket de Docker da control sobre el servidor.** Montarlo con `:ro` no lo evita, porque la API sigue aceptando órdenes. El monitor solo hace consultas, pero quien tome control de su contenedor podría hacer más. No lo expongas sin HTTPS, segundo factor y, si podés, una lista de IPs permitidas.
- Para las bases, usá un usuario que solo pueda leer estadísticas, por ejemplo con el rol `pg_monitor`.

## Limitaciones

- El historial se guarda en un archivo y cubre 24 horas. No reemplaza a Prometheus si necesitás meses de datos.
- Vigila un solo servidor y tiene un solo usuario.
- Las alertas usan Baileys, una librería no oficial de WhatsApp. Conviene vincular un número secundario.
- Las IPs no se pueden bloquear en Traefik, solo en los backends conectados.

## Pruebas

```bash
cd server
pnpm test
pnpm typecheck
```

Las pruebas cubren las reglas de alertas, la autenticación y la lectura de Docker, Traefik y PostgreSQL. El panel no tiene pruebas automáticas.

## Licencia

[MIT](LICENSE)
