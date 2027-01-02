# On the builder's own platform (#1664): this stage leaves only static files.
FROM --platform=$BUILDPLATFORM node:26-alpine AS frontend-builder

WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend ./
RUN npm run build

# On the builder's own platform (#1664): this stage leaves only a marker file,
# and emulating the target platform makes its tests time out.
FROM --platform=$BUILDPLATFORM node:26-alpine AS backend-test

WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci
COPY backend ./
# The test script fails a test after 60 s (--test-timeout); this bound fails
# the build if a test leaves a handle open that keeps the run alive (#1340).
RUN timeout 1800 npm test && touch /tmp/backend-tests-passed

FROM node:26-alpine AS backend-runtime

WORKDIR /app/backend
ENV NODE_ENV=production
COPY --from=backend-test /tmp/backend-tests-passed /tmp/backend-tests-passed
RUN rm /tmp/backend-tests-passed
COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY backend ./
RUN find . -type d -name __tests__ -prune -exec rm -rf {} +

FROM node:26-alpine

WORKDIR /app
ENV NODE_ENV=production
COPY --from=backend-runtime /app/backend ./backend
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist
COPY scripts ./scripts
EXPOSE 8504
COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "backend/server.js"]
