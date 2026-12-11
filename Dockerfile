# DSS Portal - single container: the Express API also serves the built React app, and starts
# Module 3 (Operations Control Tower) inside the same container. One rebuild updates everything.
#   docker compose up -d --build
# Data (users, settings, reports, SOPs, share files, the main database dss-portal.db, every module's files)
# lives in /app/backend/data -> volume.
# Debian-slim (not Alpine) so packages with native binaries (canvas, sharp, puppeteer, ML libs) install cleanly.
# A module that needs OS packages: add them in the runtime stage, e.g.
#   RUN apt-get update && apt-get install -y --no-install-recommends <pkg> && rm -rf /var/lib/apt/lists/*

# ---------- 1. Build the React frontend ----------
FROM node:22-bookworm-slim AS web
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---------- 2. Install backend production dependencies ----------
FROM node:22-bookworm-slim AS api-deps
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ---------- 3. Build Module 3 (Operations Control Tower, services/control-tower) ----------
# Part of the portal: the portal starts it inside this same container (backend/src/m3/service.js).
FROM node:22-bookworm-slim AS m3
ENV CI=true
# The SQLite driver (better-sqlite3) downloads a ready-made binary; these tools build it if that download fails.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app/services/control-tower
COPY services/control-tower/ ./
RUN node portal-build.mjs install && node portal-build.mjs build

# ---------- 4. Runtime image ----------
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    PORT=5100
WORKDIR /app

COPY --from=api-deps --chown=node:node /app/backend/node_modules ./backend/node_modules
COPY --chown=node:node backend/ ./backend/
COPY --from=web --chown=node:node /app/frontend/dist ./frontend/dist
COPY --from=m3 --chown=node:node /app/services/control-tower ./services/control-tower

# Data folder owned by the non-root user, so a new named volume inherits the right permissions.
RUN mkdir -p /app/backend/data/shares && chown -R node:node /app/backend/data

USER node
WORKDIR /app/backend
EXPOSE 5100
VOLUME ["/app/backend/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5100)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
