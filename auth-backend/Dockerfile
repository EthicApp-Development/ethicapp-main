# -----------------------------
# Stage 1: build frontend
# -----------------------------
FROM node:26-alpine AS frontend-builder

WORKDIR /app/frontend

COPY frontend/package*.json ./
RUN npm ci

COPY frontend ./
RUN npm run build

# -----------------------------
# Stage 2: run backend tests
# -----------------------------
FROM node:26-alpine AS backend-test

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# npm test also runs the frontend's helper tests (frontend/src/**/*.node-test.mjs),
# some of which import frontend dependencies (markdown-it, react-dom).
COPY --from=frontend-builder /app/frontend/node_modules ./frontend/node_modules
RUN npm test && touch /tmp/backend-tests-passed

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