# On the builder's own platform (#1664): this stage leaves only a marker file,
# and emulating the target platform makes its tests time out.
FROM --platform=$BUILDPLATFORM node:26 AS backend-test

WORKDIR /app/backend
COPY ethicapp/backend/package*.json ./
RUN npm ci
COPY ethicapp/backend ./
COPY ethicapp/common /app/common
# Rich text fixtures (#764), at the same path relative to the tests as in the repository.
COPY canonical-schemas/rich-text /canonical-schemas/rich-text
# AI Additions connection URL cases (#834), shared with the management console.
COPY canonical-schemas/ai-additions-connection /canonical-schemas/ai-additions-connection
# Student result schema copies (#1131), read at runtime as well; see below.
COPY canonical-schemas/ai-additions /canonical-schemas/ai-additions
# The development mock's document builder (#1134), checked against those copies.
COPY external-mock-service/student-result.js /external-mock-service/student-result.js
# The legacy v1 design schema, which the tests of the design document helpers
# read; the case representation schema, which the takeout case builder reads at
# runtime (see below); and the takeout package schemas the takeout reads at
# runtime and its tests validate documents against (#1300, #1332).
COPY canonical-schemas/ethicapp-v1.schema.json /canonical-schemas/ethicapp-v1.schema.json
COPY canonical-schemas/case-document-representation-v1.schema.json /canonical-schemas/case-document-representation-v1.schema.json
COPY canonical-schemas/takeout /canonical-schemas/takeout
# The design v2 and item type schemas (#1321), read by the item type registry
# (services/item-types/) and checked by its tests.
COPY canonical-schemas/design /canonical-schemas/design
COPY canonical-schemas/items /canonical-schemas/items
# The canonical seed manifest (#1328), whose v2 designs the backend tests check
# with design validation, as the seed does before it writes anything.
COPY database/seeds/canonical-activities/manifest.json /database/seeds/canonical-activities/manifest.json
# The design editor's participant preview fixture (#1560): the phases the
# server gives participants for one design, which a backend test checks with
# the server's own functions and the teacher app's test checks the preview
# against. At the same path relative to the tests as in the repository.
COPY ethicapp/teacher-app/src/designs/editor/preview/__tests__/fixtures /app/teacher-app/src/designs/editor/preview/__tests__/fixtures
# The teacher app's copies of server rules, which backend tests compare with
# the server's own (#1609): the composing signal, the item correction rules
# and the takeout import codes. Each module imports nothing; the app's
# package.json makes Node load them as ES modules.
COPY ethicapp/teacher-app/package.json /app/teacher-app/package.json
COPY ethicapp/teacher-app/src/dashboard/detail/chat/composingSignal.js /app/teacher-app/src/dashboard/detail/chat/composingSignal.js
COPY ethicapp/teacher-app/src/dashboard/corrections/itemCorrectionRules.js /app/teacher-app/src/dashboard/corrections/itemCorrectionRules.js
COPY ethicapp/teacher-app/src/profile/takeout/takeoutImportCodes.js /app/teacher-app/src/profile/takeout/takeoutImportCodes.js
# The teacher catalogs, which the error page reads at runtime and its tests
# check (#1623), at the path of TEACHER_APP_LOCALES_DIR
# (controllers/teacher-app.js), as in the final stage.
COPY ethicapp/teacher-app/src/i18n/locales /app/teacher-app/src/i18n/locales
# The test script fails a test after 60 s (--test-timeout); this bound fails
# the build if a test leaves a handle open that keeps the run alive (#1340).
RUN timeout 1800 npm test && touch /tmp/backend-tests-passed

# The React teacher app (#1507, epic #1501): its component tests with Vitest
# (#1512), then its Vite build, which starts from this stage, so a failing
# test stops the image build. The final image keeps only the build, which the
# backend serves under /teacher/ (backend/controllers/teacher-app.js).
# On the builder's own platform (#1664): this stage leaves only static files,
# and emulating the target platform makes its tests time out.
FROM --platform=$BUILDPLATFORM node:26 AS teacher-app-test

WORKDIR /app/teacher-app
COPY ethicapp/teacher-app/package*.json ./
RUN npm ci --no-audit --no-fund
# What the app imports from outside its folder, at the same paths relative to
# it as in the repository: the shared frontend code (#1508) and the common
# modules it imports (vite.config.js aliases). The catalogs, Font Awesome and
# the images are files of the app (#1621).
COPY frontend-shared /frontend-shared
COPY ethicapp/common/modules /ethicapp/common/modules
# The shared rich text fixtures, which the rich text editor's component test
# loads (#1550).
COPY canonical-schemas/rich-text /canonical-schemas/rich-text
COPY ethicapp/teacher-app ./
# Vitest fails a test after 5 s; this bound fails the build if something keeps
# the run alive after the tests (#1340).
RUN timeout 600 npm test

FROM teacher-app-test AS teacher-app-build

RUN npm run build

FROM node:26

ARG DEBIAN_FRONTEND=noninteractive

WORKDIR /app

# Runtime dependencies
RUN apt-get update \
    && apt-get install -y --no-install-recommends imagemagick poppler-utils \
    && rm -rf /var/lib/apt/lists/*

# The backend's production dependencies, installed at build time from the
# lockfile the tests ran with, so that a container starts without the npm
# registry (#1457). devDependencies (nodemon, socket.io-client) are left out.
# The development stack mounts the source over /app and keeps node_modules in
# its own volumes, where the entrypoint installs every dependency.
COPY ethicapp/backend/package*.json /app/backend/
RUN cd /app/backend \
    && npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force

COPY --from=backend-test /tmp/backend-tests-passed /tmp/backend-tests-passed
RUN rm /tmp/backend-tests-passed

# Application files
COPY ethicapp/backend /app/backend
COPY ethicapp/common /app/common
COPY ethicapp/scripts /app/scripts
COPY --from=teacher-app-build /app/teacher-app/dist /app/teacher-app/dist
# The teacher catalogs, which the error page reads (#1623), at the same path
# as in the repository.
COPY ethicapp/teacher-app/src/i18n/locales /app/teacher-app/src/i18n/locales
COPY database/seeds /database/seeds
# The copies of ethicapp-ai-additions' student result schemas, against which
# documents published to students are validated (#1131). The backend reads
# them at ../../../canonical-schemas/ai-additions from its services folder,
# the same path as in the repository.
COPY canonical-schemas/ai-additions /canonical-schemas/ai-additions
# The schema a takeout package's case representations follow (#1300), and the
# takeout package schemas of ethicapp-takeout/v2 (#1332) every document of a
# package is validated against before it is written (#1302), read by
# services/takeout/ at ../../../../canonical-schemas, the same path as in the
# repository. Only the schemas: not their examples or tests. Design documents
# are validated against the design v2 schema below.
COPY canonical-schemas/case-document-representation-v1.schema.json /canonical-schemas/case-document-representation-v1.schema.json
COPY canonical-schemas/takeout/*.schema.json /canonical-schemas/takeout/
# The design v2 and item type schemas (#1321), read by the item type registry
# at ../../../../canonical-schemas from services/item-types/. Only the schemas;
# a wildcard COPY flattens folders, so each item type has its own line.
COPY canonical-schemas/design/*.schema.json /canonical-schemas/design/
COPY canonical-schemas/items/semantic-differential/*.schema.json /canonical-schemas/items/semantic-differential/
COPY canonical-schemas/items/rankable-list/*.schema.json /canonical-schemas/items/rankable-list/

# Entrypoint script
COPY ethicapp/entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh /app/scripts/*.sh

# Records what the install above was made from; a production start checks it
# instead of installing.
RUN /app/scripts/npm-dependency-state.sh /app/backend omit-dev \
    > /app/backend/node_modules/.npm_dependency_state

# Persistent upload directory
RUN mkdir -p /app/backend/uploads \
    && chmod 777 /app/backend/uploads

ENTRYPOINT ["/app/entrypoint.sh"]
