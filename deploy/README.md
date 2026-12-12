# Deploy

- `release.sh` runs on the server for one commit (called by the `deploy` job of `.github/workflows/release.yml`, on a self-hosted runner labelled `ember-prod`).
- `Caddyfile` is the HTTPS proxy config: https://54-146-122-43.sslip.io -> 127.0.0.1:3000.
- `ember-front-desk.service` is a fallback unit if the server has no service yet.

Roll back: point `/opt/ember-front-desk/current` at the previous folder in `releases/` and restart the service.
Database changes are forward-only: additive changes stay; destructive ones are fixed forward with a new migration.
