# =========================================================================
# Etapa 1: Build Frontend (React + Vite + MUI)
# =========================================================================
FROM node:26-alpine AS web-builder

WORKDIR /usr/src/web
RUN npm install -g pnpm@12

COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY web/ ./
RUN pnpm run build

# =========================================================================
# Etapa 2: Build Backend Collector (Express + Socket.IO + Docker Stats)
# =========================================================================
FROM node:26-alpine AS server-builder

WORKDIR /usr/src/server
RUN npm install -g pnpm@12

COPY server/package.json server/pnpm-lock.yaml server/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY server/ ./
RUN pnpm run build

# =========================================================================
# Etapa 3: Imagen de producción
# =========================================================================
FROM node:26-alpine AS runner

WORKDIR /usr/src/app
ENV NODE_ENV=production
ENV PORT=5050

RUN npm install -g pnpm@12

COPY server/package.json server/pnpm-lock.yaml server/pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile && pnpm store prune

COPY --from=server-builder /usr/src/server/dist ./dist
COPY --from=web-builder /usr/src/web/dist ./public

EXPOSE 5050

CMD ["node", "dist/index.js"]
