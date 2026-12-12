#!/usr/bin/env bash
# Release one commit that is already unpacked in /opt/ember-front-desk/releases/<sha>.
# Order: install -> (prisma generate + migrate with the migration role) -> switch symlink -> restart -> smoke test.
set -euo pipefail
SHA="$1"
APP=/opt/ember-front-desk
REL="$APP/releases/$SHA"
CONF=/etc/ember-front-desk/release.conf   # SERVICE=..., PORT=...
SERVICE=ember-front-desk; PORT=3000
[ -f "$CONF" ] && . "$CONF"

exec 9>"$APP/.release.lock"
flock -n 9 || { echo "another release is running" >&2; exit 1; }

cd "$REL"
echo "$SHA" > REVISION

if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else echo "no lockfile: nothing to install"; fi

if [ -f prisma/schema.prisma ]; then
  npx prisma generate
  # Migration role ONLY for this one command. The service keeps its restricted login from its own env file.
  ( set -a; . /etc/ember-front-desk/migrate.env; set +a; npx prisma migrate deploy )
  # If a migration fails, set -e stops here: the symlink is untouched and the old release keeps serving.
fi

# Proxy config lives in the repo: install it only if it changed and it validates.
if ! cmp -s deploy/Caddyfile /etc/caddy/Caddyfile; then
  caddy validate --adapter caddyfile --config deploy/Caddyfile
  sudo /usr/bin/install -m 0644 "$APP/releases/$SHA/deploy/Caddyfile" /etc/caddy/Caddyfile
  sudo /usr/bin/systemctl reload caddy
fi

prev=$(readlink -f "$APP/current" 2>/dev/null || true)
ln -sfn "$REL" "$APP/current.new" && mv -Tf "$APP/current.new" "$APP/current"
sudo /usr/bin/systemctl restart "$SERVICE"

for i in $(seq 1 20); do
  if curl -fsS -H 'x-test-user: staff-a' "http://127.0.0.1:$PORT/requests" >/dev/null 2>&1; then
    echo "live: $SHA (previous: ${prev:-none})"
    ls -1dt "$APP"/releases/* | tail -n +6 | xargs -r rm -rf   # keep the last 5 releases
    exit 0
  fi
  sleep 2
done

echo "smoke test failed; switching back to ${prev:-nothing}" >&2
if [ -n "$prev" ] && [ "$prev" != "$REL" ]; then
  ln -sfn "$prev" "$APP/current.new" && mv -Tf "$APP/current.new" "$APP/current"
  sudo /usr/bin/systemctl restart "$SERVICE"
fi
exit 1
