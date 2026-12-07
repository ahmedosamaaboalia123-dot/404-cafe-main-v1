#!/usr/bin/env bash
# ==============================================================================
# 404 Coffee & Restaurant ERP - Production Symlink Rollback & Deployment Script
# Target Environment: Hostinger Cloud VPS / Shared LiteSpeed Passenger
# Directory Layout:
#   $DOMAIN/
#     ├── hbuilds/
#     │   ├── current -> versions/<version-id>
#     │   ├── versions/
#     │   │   ├── <timestamp-or-uuid>/nodejs/
#     │   ├── config/.env
#     │   └── shared/uploads/
#     └── public_html/
# ==============================================================================

set -euo pipefail

DOMAIN="${HOSTINGER_DOMAIN:-/home/u925995904/domains/mediumslateblue-dinosaur-982321.hostingersite.com}"
HBUILDS_DIR="$DOMAIN/hbuilds"
VERSIONS_DIR="$HBUILDS_DIR/versions"
CURRENT_LINK="$HBUILDS_DIR/current"

ACTION="${1:-rollback}"

echo "================================================================="
echo "⚙️  404 Coffee Release Governance Utility: [${ACTION^^}]"
echo "📂 Domain Path: $DOMAIN"
echo "================================================================="

if [ ! -d "$VERSIONS_DIR" ]; then
  echo "❌ Error: Versions directory not found at $VERSIONS_DIR"
  exit 1
fi

case "$ACTION" in
  "rollback"|"revert")
    echo "🔍 Inspecting available release versions..."
    # List versions sorted by modification time (most recent first)
    mapfile -t RELEASES < <(ls -td "$VERSIONS_DIR"/* 2>/dev/null || true)

    if [ "${#RELEASES[@]}" -lt 2 ]; then
      echo "⚠️  Cannot rollback: fewer than 2 releases found in $VERSIONS_DIR"
      exit 1
    fi

    CURRENT_TARGET=$(readlink -f "$CURRENT_LINK" || echo "")
    PREVIOUS_TARGET=""

    for rel in "${RELEASES[@]}"; do
      REAL_PATH=$(readlink -f "$rel")
      if [ "$REAL_PATH" != "$CURRENT_TARGET" ]; then
        PREVIOUS_TARGET="$REAL_PATH"
        break
      fi
    done

    if [ -z "$PREVIOUS_TARGET" ] || [ ! -d "$PREVIOUS_TARGET" ]; then
      echo "❌ Error: Unable to determine valid previous release target."
      exit 1
    fi

    echo "🔄 Current Active:  $CURRENT_TARGET"
    echo "⏪ Rolling Back To: $PREVIOUS_TARGET"

    # Atomic symlink switch
    ln -sfn "$PREVIOUS_TARGET" "$CURRENT_LINK"

    # Notify web server runtime
    if [ -d "$CURRENT_LINK/nodejs/tmp" ]; then
      touch "$CURRENT_LINK/nodejs/tmp/restart.txt"
      echo "✅ Phusion Passenger restart signaled via restart.txt"
    fi

    if command -v pm2 &>/dev/null; then
      pm2 reload 404-coffee-api --update-env 2>/dev/null || true
      echo "✅ PM2 process reload signaled"
    fi

    echo "🎉 Rollback completed successfully to $(basename "$PREVIOUS_TARGET")!"
    ;;

  "deploy")
    RELEASE_TAG="${2:-$(date +%Y%m%d%H%M%S)}"
    TARGET_DIR="$VERSIONS_DIR/$RELEASE_TAG"
    echo "🚀 Preparing new clean release deployment: $RELEASE_TAG"
    mkdir -p "$TARGET_DIR/nodejs/tmp"

    echo "Symlink atomic switch prepared for $TARGET_DIR"
    ;;

  "list")
    echo "📜 Installed Release History:"
    CURRENT_REAL=$(readlink -f "$CURRENT_LINK" || echo "")
    for rel in "$VERSIONS_DIR"/*; do
      REAL=$(readlink -f "$rel")
      if [ "$REAL" = "$CURRENT_REAL" ]; then
        echo "   👉 [ACTIVE] $(basename "$rel")"
      else
        echo "      [STORED] $(basename "$rel")"
      fi
    done
    ;;

  *)
    echo "Usage: $0 {rollback|deploy|list}"
    exit 1
    ;;
esac
