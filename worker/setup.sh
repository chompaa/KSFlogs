#!/usr/bin/env bash
# One-time setup of the KSFlogs API on your Cloudflare account (free tier is enough).
# Needs Node 18+. Run from the repo root:  bash worker/setup.sh
set -euo pipefail
cd "$(dirname "$0")"

echo "== Installing wrangler (Cloudflare's CLI)"
npm install --no-audit --no-fund >/dev/null

echo "== Logging in to Cloudflare (a browser window opens)"
npx wrangler whoami >/dev/null 2>&1 || npx wrangler login

echo "== Creating the R2 bucket for replay files"
npx wrangler r2 bucket create ksflogs-recs 2>&1 | grep -v "already exists" || true

echo "== Creating the D1 database for the log index"
if grep -q REPLACE_WITH_D1_DATABASE_ID wrangler.toml; then
  out=$(npx wrangler d1 create ksflogs 2>&1 || true)
  id=$(printf '%s' "$out" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)
  if [ -z "$id" ]; then id=$(npx wrangler d1 list --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s).find(x=>x.name==="ksflogs");process.stdout.write(d?d.uuid:"")})'); fi
  [ -n "$id" ] || { echo "Could not find the D1 database id"; exit 1; }
  sed -i.bak "s/REPLACE_WITH_D1_DATABASE_ID/$id/" wrangler.toml && rm -f wrangler.toml.bak
fi
npx wrangler d1 execute ksflogs --remote --file schema.sql >/dev/null

echo "== Setting the admin key (uploads made with it count as verified)"
token=$(node -e 'console.log(require("crypto").randomBytes(24).toString("base64url"))')
printf '%s' "$token" | npx wrangler secret put ADMIN_TOKEN >/dev/null

echo "== Deploying"
url=$(npx wrangler deploy 2>&1 | grep -oE 'https://[a-z0-9.-]+\.workers\.dev' | head -1)
[ -n "$url" ] || { echo "Deploy finished but no workers.dev address was printed; check 'npx wrangler deployments list'"; exit 1; }
sed -i.bak "s#api: '[^']*'#api: '$url'#" ../site/config.js && rm -f ../site/config.js.bak

cat <<EOF

Done.
  API address:  $url   (written to site/config.js; commit and push it to switch the site over)
  Admin key:    $token
Keep the admin key private. Paste it into "Admin key…" on the site's Upload logs page,
or use it with the bulk importer:
  KSF_API=$url KSF_ADMIN_TOKEN=$token node tools/bulk-upload.js /path/to/recs
EOF
