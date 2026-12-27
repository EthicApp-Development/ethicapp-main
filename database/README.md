# Database migrations

This directory contains Flyway migrations for setting up and evolving the
EthicApp PostgreSQL schema.

Migration scripts live in `database/migrations` and follow Flyway's standard
versioned naming convention:

```text
V1__base_active_schema.sql
V2__designs_and_activities.sql
```

The development stack uses the official `postgres:18` image plus a Flyway 13
service (`flyway/flyway:13.15.0-alpine`). On `docker compose up`, Compose waits
for PostgreSQL to become healthy, runs Flyway from
`filesystem:/flyway/migrations`, and starts the application services after
migrations complete.

Production deployments should use the `db-migrations` image built from this
directory. That image is based on the same Flyway image and copies
`database/migrations` into `/flyway/migrations`, so production runtimes can
execute migrations without a repository checkout or bind-mounted SQL directory. Its entrypoint accepts the
same `PG*` connection variables used by the application services and maps them
to Flyway configuration before running `flyway migrate`. It also falls back to
`POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD` for deployments that pass
the PostgreSQL container env file to the migration job.

Useful commands:

```bash
npm run db:migrate
npm run db:info
npm run db:validate
```

If you run the development stack with an explicit Compose project name, use the
same project name when removing volumes:

```bash
docker compose -p ethicapp down -v --remove-orphans
docker compose -p ethicapp up --build
```

## PostgreSQL 18 and local databases from PostgreSQL 16

The development database keeps its data in the `postgres-data` volume, mounted
at `/var/lib/postgresql`: from version 18 on, the official image stores each
major version in its own directory there (`/var/lib/postgresql/18/docker`).
Until December 2026 the stack ran `postgres:16` with a volume named `pgdata`,
mounted at `/var/lib/postgresql/data`. PostgreSQL 18 cannot open that data
directory, so the stack does not use the old volume and leaves it untouched.

After pulling this change, `docker compose up` starts PostgreSQL 18 on an empty
`postgres-data` volume, Flyway applies every migration and the services seed
the development data, as on a fresh checkout. Your earlier local data is still
in the old volume (`<project>_pgdata`, for example `ethicapp_pgdata`). It stays
there until you remove it, or until you run `docker compose down -v`: Compose
removes every volume labelled with the project, the old one included, even
though the Compose file no longer declares it.

To carry that data over, dump it with PostgreSQL 16 and restore it into
PostgreSQL 18. Set `P` to your Compose project: the `-p` value you use, or the
checkout's directory name when you use none.

```bash
P=ethicapp

# 1. Dump the old volume with a temporary PostgreSQL 16 container.
docker compose -p "$P" stop
docker run -d --name "$P-pg16-dump" -e POSTGRES_PASSWORD=postgres \
  -v "${P}_pgdata:/var/lib/postgresql/data" postgres:16
until docker exec "$P-pg16-dump" pg_isready -h 127.0.0.1 -U postgres -d ethicapp; do sleep 1; done
POSTGRES_CONTAINER_NAME="$P-pg16-dump" npm run pgdump -- database/dumps/ethicapp-pg16.dump
docker rm -f "$P-pg16-dump"

# 2. Start the stack on PostgreSQL 18 and restore the dump into it.
docker compose -p "$P" up -d
POSTGRES_CONTAINER_NAME="$P-postgresql-1" npm run pgrestore -- database/dumps/ethicapp-pg16.dump

# 3. Apply any migration newer than the dump, then restart the services.
docker compose -p "$P" run --rm flyway migrate
docker compose -p "$P" restart
```

Do not run `docker compose down -v` before step 1 has written the dump.
`docker rm -f` without `-v` keeps the old volume. When the restored database
works, remove the old volume with `docker volume rm "${P}_pgdata"`.

A container started with the old mount, `/var/lib/postgresql/data`, refuses to
start on PostgreSQL 18 with a message about `pg_upgrade`, so an old
`docker-compose.override.yml` or command line fails loudly instead of creating
a second, empty database.
