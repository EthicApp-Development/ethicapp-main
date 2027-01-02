# Build context: the repository root (`docker build -f ethicapp-student/Dockerfile .`),
# because the frontend imports code from frontend-shared/ and
# ethicapp/common/modules/ (#1508), and its tests read contracts kept elsewhere
# in the repository.

# -----------------------------
# Stage 1: run frontend tests
# -----------------------------
# On the builder's own platform (#1664): this stage leaves only static files,
# and emulating the target platform makes its tests time out.
FROM --platform=$BUILDPLATFORM node:26-alpine AS frontend-test

# Same layout as the repository, so the frontend finds the shared folders at
# the same paths relative to itself (vite.config.js, package.json "test").
WORKDIR /repo/ethicapp-student/frontend
COPY ethicapp-student/frontend/package*.json ./
RUN npm ci
COPY ethicapp-student/frontend ./
# Rich text fixtures (#764).
COPY canonical-schemas/rich-text /repo/canonical-schemas/rich-text
# Shared frontend code and its tests, run by `npm test` (#1508).
COPY frontend-shared /repo/frontend-shared
# The modules of ethicapp/common/modules/ that frontend-shared/ imports through
# the `@ethicapp/common` alias.
COPY ethicapp/common/modules/rich-text.js \
     ethicapp/common/modules/youtube-urls.js \
     ethicapp/common/modules/google-document-urls.js \
     /repo/ethicapp/common/modules/
# The server side of the composing signal contract (#656).
COPY ethicapp/backend/helpers/composing-signal.js /repo/ethicapp/backend/helpers/
RUN npm test

# -----------------------------
# Stage 2: build frontend
# -----------------------------
# Starts from the test stage, so a failing frontend test stops the build.
FROM frontend-test AS frontend-builder

RUN npm run build

# -----------------------------
# Stage 3: run backend tests
# -----------------------------
# On the builder's own platform (#1664): this stage leaves only a marker file,
# and emulating the target platform makes its tests time out.
FROM --platform=$BUILDPLATFORM node:26-alpine AS backend-test

WORKDIR /app/backend
COPY ethicapp-student/backend/package*.json ./
RUN npm ci
COPY ethicapp-student/backend ./
# The test script fails a test after 60 s (--test-timeout); this bound fails
# the build if a test leaves a handle open that keeps the run alive (#1340).
RUN timeout 1800 npm test && touch /tmp/backend-tests-passed

# -----------------------------
# Stage 4: build backend
# -----------------------------
FROM node:26-alpine AS backend-builder

WORKDIR /app
COPY --from=backend-test /tmp/backend-tests-passed /tmp/backend-tests-passed
RUN rm /tmp/backend-tests-passed
COPY ethicapp-student/backend/package*.json ./
RUN npm ci --omit=dev
COPY ethicapp-student/backend ./backend
RUN find backend -type d -name __tests__ -prune -exec rm -rf {} +
COPY --from=frontend-builder /repo/ethicapp-student/frontend/dist ./frontend/dist
COPY ethicapp-student/scripts ./scripts

# -----------------------------
# Stage 5: runtime
# -----------------------------
FROM node:26-alpine

WORKDIR /app
ENV NODE_ENV=production
COPY --from=backend-builder /app /app
EXPOSE 8503
COPY ethicapp-student/docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "backend/server.js"]
