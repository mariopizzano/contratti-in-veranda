# syntax=docker/dockerfile:1
# =============================================================================
# Monopoly 3D — immagine di produzione (Node 22 + tsx + Vite build)
#
# Stage "builder": installa tutte le dipendenze (workspaces npm) e compila il
# frontend in apps/web/dist. Il server non viene compilato: a runtime viene
# eseguito direttamente da sorgente TypeScript con tsx (come `npm start`).
#
# Stage "runtime": immagine minimale con solo ciò che serve al server:
#   - apps/server (sorgenti TS + package.json/tsconfig)
#   - packages/* (sorgenti TS dei workspace, risolti da tsx tramite i symlink
#     in node_modules/@monopoly/*)
#   - apps/web/dist (build statica servita da WEB_DIST)
#   - node_modules completo del builder
#
# Perché node_modules completo e non `npm prune --omit=dev`?
#   `tsx` (insieme a esbuild) è ora in `dependencies` del package.json root perché
#   serve a runtime (`npm start` = `tsx apps/server/src/index.ts`), quindi in teoria
#   basterebbe `npm ci --omit=dev`; l'immagine copia comunque node_modules dal
#   builder per semplicità e riproducibilità (include anche qualche devDependency,
#   immagine più grande ma nessun passaggio fragile). In futuro si potrà
#   ottimizzare compilando il server con esbuild/tsup.
# =============================================================================

# ------------------------------- builder -------------------------------------
FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Manifesti copiati prima dei sorgenti: lo strato `npm ci` resta in cache finché
# non cambiano package.json / package-lock.json dei workspace.
COPY package.json package-lock.json ./
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/
COPY packages/protocol/package.json ./packages/protocol/
COPY packages/themes/package.json ./packages/themes/
COPY packages/game-engine/package.json ./packages/game-engine/

# --include=dev esplicito: servono Vite/TypeScript per la build e tsx a runtime.
RUN npm ci --include=dev --no-audit --no-fund

# Sorgenti (node_modules, dist, .env, test e docs sono esclusi da .dockerignore).
COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps/server ./apps/server
COPY apps/web ./apps/web

# Build del solo frontend: `npm run build` -> `npm run build -w @monopoly/web`
# (Vite, outDir apps/web/dist).
RUN npm run build

# ------------------------------- runtime -------------------------------------
FROM node:22-bookworm-slim AS runtime

# Valori di default del container (docker-compose.yml li rende espliciti).
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    WEB_DIST=/app/apps/web/dist \
    DATA_DIR=/data

WORKDIR /app

# /data deve essere scrivibile dall'utente non root `node` (uid 1000). Un volume
# named creato da Docker e montato qui per la prima volta eredita questa
# ownership. Se in futuro si usa un bind mount, va fatto chown 1000:1000.
RUN mkdir -p /data && chown node:node /data

# Manifesti, dipendenze e sorgenti necessari a runtime.
# I symlink dei workspace in node_modules/@monopoly/* puntano a ../../packages/*
# e ../../apps/*, quindi quei percorsi devono esistere anche nel runtime.
COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/tsconfig.base.json ./tsconfig.base.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/apps/server ./apps/server
COPY --from=builder /app/apps/web/package.json ./apps/web/package.json
COPY --from=builder /app/apps/web/dist ./apps/web/dist

USER node

EXPOSE 3000
VOLUME ["/data"]

# Healthcheck su /api/health (Node 22 ha fetch globale; nessuna dipendenza extra).
# Se si modifica PORT nel container, aggiornare anche questo URL e compose.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

# Equivale a `npm start` (`tsx apps/server/src/index.ts`) ma senza il wrapper npm:
# Node esegue direttamente il loader tsx, con segnali e PID 1 più puliti.
CMD ["node", "--import", "tsx", "apps/server/src/index.ts"]
