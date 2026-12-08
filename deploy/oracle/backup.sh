#!/usr/bin/env bash
# KurdOverlay — daily backup
#
# Safe with a running service: uses SQLite's online backup API (`sqlite3 .backup`),
# so the database is copied consistently while the Node process keeps writing.
#
# Installed by install.sh as a systemd timer (kurdoverlay-backup.timer) or add to
# root's crontab:
#   15 4 * * * /opt/kurdoverlay/app/deploy/oracle/backup.sh >> /var/log/kurdoverlay-backup.log 2>&1

set -euo pipefail

APP_DIR="/opt/kurdoverlay/app"
OUT_DIR="/opt/kurdoverlay/backups"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-7}"
STAMP="$(date +%Y%m%d-%H%M%S)"
WORK="$(mktemp -d)"
DEST="$OUT_DIR/$STAMP"

mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR"

cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT

echo "[$(date -Is)] backup start -> $DEST"

# 1) SQLite — consistent snapshot, no locking of the live writers.
if [ -f "$APP_DIR/data/tikflux.db" ]; then
  sqlite3 "$APP_DIR/data/tikflux.db" ".backup '$WORK/tikflux.db'"
  sqlite3 "$WORK/tikflux.db" "PRAGMA integrity_check;" | head -n 1
fi

# 2) JSON state files (editable from the dashboard).
for f in supporters_data.json alert_catalog.json; do
  [ -f "$APP_DIR/$f" ] && cp -a "$APP_DIR/$f" "$WORK/" || true
done
[ -f "$APP_DIR/data/gift-gallery.json" ] && cp -a "$APP_DIR/data/gift-gallery.json" "$WORK/" || true

# 3) Uploaded action media (may be large — keep it out of the tarball if you
#    move uploads/ to R2 later; then set BACKUP_UPLOADS=0).
if [ "${BACKUP_UPLOADS:-1}" = "1" ] && [ -d "$APP_DIR/tiktok-service/uploads" ]; then
  tar -C "$APP_DIR/tiktok-service" -czf "$WORK/uploads.tar.gz" uploads
fi

mkdir -p "$DEST"
mv "$WORK"/* "$DEST"/ 2>/dev/null || true

# 4) Prune old backups.
find "$OUT_DIR" -mindepth 1 -maxdepth 1 -type d -mtime "+$KEEP_DAYS" -print -exec rm -rf {} + || true

echo "[$(date -Is)] backup done: $(du -sh "$DEST" | cut -f1)"
