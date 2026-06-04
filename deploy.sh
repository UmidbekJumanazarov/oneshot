#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# deploy.sh — Build & package the oneshot server for production deployment
# Usage:  bash deploy.sh
# Output: server-deploy.tar.gz  (upload this to your VPS / hosting)
#
# On the server, after extracting:
#   npm install   ← once (installs uWebSockets.js + @msgpack/msgpack)
#   node server.js
# ─────────────────────────────────────────────────────────────────────────────
set -e

ROOT="$(cd "$(dirname "$0")" && pwd)"
SERVER="$ROOT/server"
SHARED="$ROOT/shared"
OUT="$ROOT/server-deploy"
ARCHIVE="$ROOT/server-deploy.tar.gz"

echo ""
echo "╔══════════════════════════════════════╗"
echo "║   ONESHOT SERVER — PRODUCTION BUILD  ║"
echo "╚══════════════════════════════════════╝"
echo ""

# 1. Build shared
echo "▶ [1/4] Building shared package..."
cd "$SHARED"
npx tsc --build tsconfig.json
echo "    ✓ shared built"

# 2. Bundle server → single dist/server.js (esbuild)
echo "▶ [2/4] Bundling server (esbuild)..."
cd "$SERVER"
npm run build:prod
echo "    ✓ dist/server.js ready ($(du -sh dist/server.js | cut -f1))"

# 3. Assemble deploy folder
echo "▶ [3/4] Assembling deploy package..."
rm -rf "$OUT"
mkdir -p "$OUT"

cp "$SERVER/dist/server.js" "$OUT/server.js"
cp "$SERVER/.env.example"   "$OUT/.env.example"
[ -f "$SERVER/.env" ] && cp "$SERVER/.env" "$OUT/.env" && echo "    ✓ .env copied"

cp -r "$SERVER/maps" "$OUT/maps"
echo "    ✓ maps/ copied ($(ls "$SERVER/maps"/*.json | wc -l | tr -d ' ') maps)"

# package.json with only the 2 native deps esbuild could not inline.
# Server admin runs `npm install` once after extracting.
cat > "$OUT/package.json" <<'EOF'
{
  "name": "oneshot-server",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "start": "node server.js"
  },
  "dependencies": {
    "@msgpack/msgpack": "^3.1.3",
    "uWebSockets.js": "uNetworking/uWebSockets.js#v20.44.0"
  }
}
EOF
echo "    ✓ package.json created"

# 4. Pack — NO node_modules in archive
echo "▶ [4/4] Creating archive..."
cd "$ROOT"
tar -czf "$ARCHIVE" -C "$OUT" --exclude="node_modules" .
ARCHIVE_SIZE=$(du -sh "$ARCHIVE" | cut -f1)
echo "    ✓ server-deploy.tar.gz ($ARCHIVE_SIZE)"

echo ""
echo "╔═══════════════════════════════════════════════════════════╗"
echo "║  ✅  DONE!  Upload server-deploy.tar.gz to your server   ║"
echo "╚═══════════════════════════════════════════════════════════╝"
echo ""
echo "  On the server:"
echo "    mkdir -p ~/oneshot-server"
echo "    tar -xzf server-deploy.tar.gz -C ~/oneshot-server"
echo "    cd ~/oneshot-server"
echo "    npm install          ← only needed ONCE (or after update)"
echo "    cp .env.example .env ← fill in your settings"
echo "    node server.js"
echo ""
echo "  Or with PM2 (background process):"
echo "    pm2 start server.js --name oneshot"
echo ""
