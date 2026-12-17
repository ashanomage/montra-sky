#!/usr/bin/env bash
# Montra Sky deploy: build, ship the server files to your host, mirror the site,
# bundle the host's current star set, and publish to Cloudflare Pages.
#   SKY_HOST=user@your-server SKY_KEY=~/.ssh/your-key bash scripts/deploy.sh [main]
# Required env:
#   SKY_HOST   ssh target, e.g. ubuntu@203.0.113.10
# Optional env:
#   SKY_KEY            ssh private key path (default ~/.ssh/id_ed25519)
#   SKY_REMOTE_DIR     server app folder on the host (default /opt/montrasky)
#   SKY_REMOTE_WWW     static data folder on the host (default /var/www/montrasky)
#   SKY_PAGES_PROJECT  Cloudflare Pages project (default montrasky)
#   SKY_DEPLOY_DIR     local staging folder (default a temp folder)
set -euo pipefail
cd "$(dirname "$0")/.."

H="${SKY_HOST:?set SKY_HOST to user@your-server}"
K="${SKY_KEY:-$HOME/.ssh/id_ed25519}"
OUT="${SKY_DEPLOY_DIR:-$(mktemp -d)}"
REMOTE_DIR="${SKY_REMOTE_DIR:-/opt/montrasky}"
REMOTE_WWW="${SKY_REMOTE_WWW:-/var/www/montrasky}"
PAGES_PROJECT="${SKY_PAGES_PROJECT:-montrasky}"

npx vite build

# The server code ships too (it is not part of the static site).
scp -q -i "$K" server/lib.mjs server/api.mjs server/indexer.mjs server/snapshot.mjs "$H:$REMOTE_DIR/"

# Mirror the site on the host. Its own /data folder stays fresh every 30 minutes.
rm -rf "$OUT" && mkdir -p "$OUT"
tar --force-local -czf "$OUT/site.tgz" -C dist .
scp -q -i "$K" "$OUT/site.tgz" "$H:/tmp/montrasky-site.tgz"
ssh -i "$K" "$H" "cd $REMOTE_WWW && find . -mindepth 1 -maxdepth 1 ! -name data -exec rm -rf {} + && tar -xzf /tmp/montrasky-site.tgz && rm /tmp/montrasky-site.tgz && pm2 restart montrasky-api >/dev/null && echo 'Host updated'"

# Pages: bundle the host's current star set so the CDN copy works on its own.
VER=$(ssh -i "$K" "$H" "cat $REMOTE_WWW/data/latest.json" | sed -E 's/.*"ver":"([0-9]+)".*/\1/')
echo "star set $VER"
mkdir -p "$OUT/site"
cp -r dist/. "$OUT/site/"
mkdir -p "$OUT/site/data"
ssh -i "$K" "$H" "cd $REMOTE_WWW/data && tar -cf - $VER latest.json" | tar --force-local -xf - -C "$OUT/site/data"
cp -r functions "$OUT/functions" 2>/dev/null || true
cat > "$OUT/site/_headers" <<'EOF'
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/data/*
  Cache-Control: public, max-age=604800, immutable
/data/latest.json
  Cache-Control: public, max-age=60
EOF
cp wrangler.jsonc "$OUT/wrangler.jsonc"
sed -i 's/"pages_build_output_dir": "dist"/"pages_build_output_dir": "site"/' "$OUT/wrangler.jsonc"
(cd "$OUT" && npx --yes wrangler pages deploy site --project-name "$PAGES_PROJECT" --branch dev --commit-dirty=true)
if [ "${1:-}" = "main" ]; then
  (cd "$OUT" && npx --yes wrangler pages deploy site --project-name "$PAGES_PROJECT" --branch main --commit-dirty=true)
fi
