# ProjectOne Laravel + React Docker Boilerplate

Docker-first Laravel 13 + official React starter kit with PostgreSQL, Redis,
Horizon, Reverb, Vite, Nginx, isolated tests, Dev Container and OCI CI/CD templates.

## Requirements

- Docker Engine and Docker Compose v2
- Git
- VS Code (optional; Dev Containers extension recommended)

No host PHP, Composer, Node.js or npm installation is required.

## First-time setup

```bash
cp .env.example .env
# Edit .env and set a non-default DB_PASSWORD.
chmod +x scripts/*.sh docker/scripts/*.sh
./scripts/setup.sh
```

The explicitly invoked one-shot `setup` service creates `src/` with the official
React starter kit, installs Composer/npm dependencies, installs Horizon and Reverb,
builds frontend assets, waits for PostgreSQL and applies migrations. It uses the
`bootstrap` Compose profile, so ordinary `docker compose up -d` does not rerun
scaffolding or dependency installation. Reverb/Echo setup is non-interactive;
generated source remains owned by the invoking host user, with Laravel runtime
directories writable by PHP-FPM.

Open http://localhost:8080.

`setup.sh` creates the root `.env` from `.env.example` only when it is missing.
Set `DB_PASSWORD` first. It builds the setup image, starts PostgreSQL and Redis,
runs the one-shot `setup` service with the `bootstrap` profile, configures Vite,
then starts the development stack. The bootstrap script scaffolds the official
Laravel React starter kit only when `src/artisan` is absent and `src/` is empty
(apart from `.gitkeep`, `vendor` and `node_modules`). It installs Composer and
frontend dependencies, Horizon, Reverb and Echo, builds assets, waits for
PostgreSQL, migrates, clears cached config, and fixes generated source ownership
to the invoking host UID/GID. Existing non-empty source without `artisan` causes
bootstrap to stop so those files are not overwritten.

## Daily development

```bash
./scripts/dev.sh
docker compose logs -f app
docker compose ps
```

- Laravel/Nginx: http://localhost:8080
- Vite HMR: http://localhost:5173
- Reverb: ws://localhost:6001

`dev.sh` starts the default Compose services in detached mode and prints their
status. The root `.env` controls `COMPOSE_PROJECT_NAME`, `APP_PORT`, `VITE_PORT`,
`REVERB_PORT`, `APP_URL`, and the local PostgreSQL credentials. The defaults
are shown in `.env.example`.

## Script reference

All project scripts change to the repository root before running. Mark them
executable once with `chmod +x scripts/*.sh docker/scripts/*.sh`, or invoke a
script with `bash scripts/<name>.sh`.

| Script | Purpose |
| --- | --- |
| `scripts/setup.sh` | Prepare `.env` if needed, build and run bootstrap, configure Vite, and start development services. |
| `scripts/dev.sh` | Start the standard development Compose stack and show service status. |
| `scripts/test.sh` | Run the isolated test Compose profile using separate PostgreSQL/Redis services and dependency volumes. It installs dependencies, runs `migrate:fresh` against `laravel_test`, Composer CI checks, and a frontend build. |
| `scripts/build.sh` | Build local production PHP and Nginx images from scaffolded `src/`. Defaults: `projectone-app:local` and `projectone-nginx:local`; override with `IMAGE_APP` and `IMAGE_NGINX`. |
| `scripts/diagnose.sh` | Show Docker versions, validate Compose, list services and recent logs, then attempt Laravel status and migration checks when `src/artisan` exists. Laravel checks may fail while services are stopped; those failures do not stop the report. |
| `scripts/deploy-production.sh` | Deploy digest-pinned GHCR images listed in `.release-images` (or `RELEASE_FILE`), back up PostgreSQL, migrate, update services and wait for health checks. On rollout failure it restores the old app/Nginx images, or stops an incomplete initial stack. |
| `scripts/backup-production.sh` | Create an archive-checked custom-format PostgreSQL dump with restrictive permissions. |
| `docker/scripts/bootstrap.sh` | Container-side scaffold and dependency/bootstrap work, normally run by `setup.sh` through Compose. |
| `docker/scripts/healthcheck.sh` | Check that PHP-FPM accepts connections on port 9000; used by the PHP container health check. |

For build-time frontend settings, `build.sh` accepts `VITE_APP_NAME`,
`VITE_REVERB_APP_KEY`, `VITE_REVERB_HOST`, `VITE_REVERB_PORT`, and
`VITE_REVERB_SCHEME`. These are compiled into client assets; the Reverb app
secret must not be passed as a Vite setting.

## Tests

Tests use separate PostgreSQL and Redis services and do not use the development
database:

```bash
./scripts/test.sh
```

The test profile uses its own `test-postgres` and `test-redis` services and
dedicated dependency volumes. Its `migrate:fresh` command is scoped to the
`laravel_test` database in that profile, not the development database.

## Production image build

Run after `src/` has been scaffolded and its lockfiles are committed:

```bash
./scripts/build.sh
```

The production PHP image contains PHP-FPM and production Composer dependencies.
The separate Nginx image contains only public assets and the Nginx configuration.
Pass `VITE_REVERB_APP_KEY` and `VITE_REVERB_HOST` (and optionally the other
`VITE_REVERB_*` settings) as build arguments for production. These values are
public client configuration and are compiled into the frontend; do not pass
Reverb secrets as Vite variables.

`scripts/build.sh` requires `src/artisan` and builds two targets from
`docker/php/Dockerfile`: `production` for the PHP application and
`nginx-production` for static public assets plus Nginx configuration. Set
`IMAGE_APP` and `IMAGE_NGINX` to change the local tags.

## OCI deployment preparation

1. Provision a separate production database/Redis strategy or use the included
   Compose services for a small single-VM deployment.
2. Copy `.env.production.example` to `/opt/projectone/.env.production` on the VM
   and fill every placeholder. Never commit the real file.
3. Set Laravel `APP_KEY`, `APP_ENV=production`, `APP_DEBUG=false`,
   `APP_URL`, database credentials, Redis settings, and Reverb credentials.
4. Configure GitHub repository variables `VITE_REVERB_APP_KEY` and
   `VITE_REVERB_HOST` for the public WebSocket client. Configure OCI/GHCR
   Actions secrets:
   `OCI_HOST`, `OCI_USER`, `OCI_APP_DIR`, `OCI_SSH_PRIVATE_KEY`,
   `OCI_KNOWN_HOSTS`, `GHCR_READ_TOKEN`.
5. Set GitHub branch protection for `main` and configure a protected
   `production` Environment with required reviewers. The deploy workflow only
   runs after a successful `Docker CI` push workflow on `main`.
6. On the VM, restrict `.env.production` to mode `600` or `400`. Configure
   `TRUSTED_PROXIES` to the actual edge proxy IPs/CIDRs,
   `REVERB_ALLOWED_ORIGINS` to the application hostname, an actual production
   mail transport, and `HORIZON_ADMIN_EMAILS` if operators need Horizon access.
   The example disables public registration and enables secure session cookies.
7. Ensure the VM has Docker Engine/Compose, outbound GHCR access, a firewall,
   and TLS at a trusted edge. Do not publish PostgreSQL or Redis ports publicly.

After CI succeeds on `main`, the deployment workflow builds and publishes
commit-SHA-tagged images with SBOM/provenance, then deploys the exact Buildx
image digests. It copies the Compose file and release helper scripts to the VM.
The helper creates and archive-checks a local PostgreSQL dump, runs migrations
using the new image, updates the stack, waits for health checks, and restores
the prior app/Nginx images if rollout health fails. It does not reverse database
migrations. A local dump is not an off-host backup: schedule encrypted off-host
copies and test restores before production use.

On the VM, `scripts/deploy-production.sh` reads two lines from
`.release-images`: first the app image digest, then the Nginx image digest.
Both must be GHCR references pinned with `@sha256:` and have the expected
`-app`/`-nginx` names. The script also requires readable `.env.production` with
mode `600` or `400`. `COMPOSE_FILE` can select another production Compose file;
`RELEASE_FILE` can select another release manifest. It first waits for
PostgreSQL and Redis, makes and archive-checks a local dump, pulls the release
images, runs `php artisan migrate --force` with the new app image, then updates
the stack and waits up to 180 seconds for health checks. A failed service
rollout restores the previous app and Nginx image references when available;
database migrations are not reversed. After success it writes the deployed
image digests atomically to the private `.deploy-images` file and removes the
release manifest. Keep off-host backups and a tested database recovery plan.

The GitHub deployment job copies the Compose file and the two production
scripts to `OCI_APP_DIR`, writes the image digest manifest, authenticates to
GHCR for the pull, runs the deploy helper over SSH, and logs out afterward.
Required deployment secrets are `OCI_HOST`, `OCI_USER`, `OCI_APP_DIR`,
`OCI_SSH_PRIVATE_KEY`, `OCI_KNOWN_HOSTS`, and `GHCR_READ_TOKEN`. Public Vite
settings are repository variables; `VITE_REVERB_APP_KEY` and
`VITE_REVERB_HOST` are required by the workflow, with `VITE_APP_NAME`,
`VITE_REVERB_PORT`, and `VITE_REVERB_SCHEME` optional.

### Production backup command

Run on the VM from the deployment directory:

```bash
bash scripts/backup-production.sh
```

The command requires `.env.production` mode `600` or `400`. It takes image
references from `IMAGE_APP` and `IMAGE_NGINX`, or falls back to the two lines in
`.deploy-images` written by a successful deployment. Dumps are named
`backups/postgres-<UTC timestamp>.dump`, created with mode `600`, checked with
`pg_restore --list`, then moved into place. Override the output directory with
`BACKUP_DIR` or the Compose file with `COMPOSE_FILE`. The ignored `backups/`
directory and local dump are not a substitute for encrypted off-host retention.

## Important operational rules

- Commit `src/`, `composer.lock`, and `package-lock.json` to Git after the first
  successful scaffold. Do not regenerate the starter kit on every deployment.
- After a successful deployment, `bash scripts/backup-production.sh` uses the
  private, ignored `.deploy-images` state file to create an archive-checked
  local PostgreSQL backup. Configure secure off-host retention and include
  uploaded files; regularly exercise a restore.
- Do not use `docker compose down -v` unless you intend to delete named data volumes.
- Docker base/service images and GitHub Actions are digest/SHA pinned and
  Dependabot is configured to propose updates. Review and test those updates.
- The deploy job requires the repository's `production` Environment to be
  configured with approval/branch protection; workflow YAML cannot create those
  repository-level controls.
- For zero-downtime releases, use a deployment platform/orchestrator or a
  blue-green strategy; basic Compose replacement is not zero downtime.
- Reverb is routed through the Nginx production configuration at `/app/` and
  `/apps/`. Validate the public WebSocket URL and TLS/Cloudflare settings.
- Horizon and Reverb require their respective Laravel packages/configuration,
  installed during the bootstrap step.

## Troubleshooting

```bash
./scripts/diagnose.sh
docker compose logs -f setup
docker compose logs -f postgres redis
docker compose exec app php artisan about
docker compose exec app php artisan migrate:status
```

`diagnose.sh` includes recent logs for setup, app, Nginx, Vite, PostgreSQL,
Redis, Horizon, Reverb and the scheduler. Its Laravel checks are best-effort so
you still get the Docker/Compose and service report when the app is unavailable.

If you need to reset only the app dependencies, remove the `composer_vendor`
or `node_modules` volume deliberately. Do not remove `postgres_data` or
`redis_data` to solve dependency problems.
