# -----------------------------
# Stage 1: build frontend
# -----------------------------
# On the builder's own platform (#1664): this stage leaves only static files.
FROM --platform=$BUILDPLATFORM node:26-alpine AS frontend-builder

WORKDIR /app/frontend

COPY frontend/package*.json ./
RUN npm ci

COPY frontend ./
RUN npm run build

# -----------------------------
# Stage 2: run backend tests
# -----------------------------
# On the builder's own platform (#1664): this stage leaves only a marker file,
# and emulating the target platform makes its tests time out.
FROM --platform=$BUILDPLATFORM node:26-alpine AS backend-test

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# npm test also runs the frontend's helper tests (frontend/src/**/*.node-test.mjs),
# some of which import frontend dependencies (markdown-it, react-dom).
COPY --from=frontend-builder /app/frontend/node_modules ./frontend/node_modules
# The test script fails a test after 60 s (--test-timeout); this bound fails
# the build if a test leaves a handle open that keeps the run alive (#1340).
RUN timeout 1800 npm test && touch /tmp/backend-tests-passed

# -----------------------------
# Stage 3: build backend
# -----------------------------
FROM node:26-alpine AS backend-builder

WORKDIR /app

COPY --from=backend-test /tmp/backend-tests-passed /tmp/backend-tests-passed
RUN rm /tmp/backend-tests-passed

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

# Copiar build del frontend al directorio público servido por Express
COPY --from=frontend-builder /app/frontend/dist ./public/app

# -----------------------------
# Stage 4: runtime
# -----------------------------
FROM node:26-alpine

WORKDIR /app

ENV NODE_ENV=production

COPY --from=backend-builder /app /app

EXPOSE 8502

COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server.js"]