#!/usr/bin/env bash
# Copy the database somewhere off this computer: `npm run db:backup`.
#   BACKUP_DIR      a folder that syncs elsewhere (Google Drive, iCloud Drive, Dropbox, an external disk)
#   BACKUP_S3_URL   or an S3-compatible bucket (s3://bucket/path), with the aws command and its keys set up
#   BACKUP_KEEP     how many copies to keep in BACKUP_DIR (default 30)
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env.local ] && DATABASE_URL="${DATABASE_URL:-$(grep '^DATABASE_URL=' .env.local | cut -d= -f2-)}"
: "${DATABASE_URL:?Set DATABASE_URL}"
if [ -z "${BACKUP_DIR:-}" ] && [ -z "${BACKUP_S3_URL:-}" ]; then
  echo "Set BACKUP_DIR (a folder that syncs off this computer) or BACKUP_S3_URL." >&2; exit 1
fi
PG_DUMP="$(command -v pg_dump || echo /opt/homebrew/opt/postgresql@16/bin/pg_dump)"
PG_RESTORE="$(dirname "$PG_DUMP")/pg_restore"
file="agilitas-$(date -u +%Y-%m-%dT%H%M).dump"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
"$PG_DUMP" --format=custom --no-owner --dbname="$DATABASE_URL" --file="$tmp/$file"
"$PG_RESTORE" --list "$tmp/$file" > /dev/null   # the copy must be readable before it replaces anything
if [ -n "${BACKUP_DIR:-}" ]; then
  mkdir -p "$BACKUP_DIR"
  cp "$tmp/$file" "$BACKUP_DIR/$file"
  # Keep the newest copies only.
  ls -1t "$BACKUP_DIR"/agilitas-*.dump 2>/dev/null | tail -n +"$(( ${BACKUP_KEEP:-30} + 1 ))" | while read -r old; do rm -f "$old"; done
  echo "Saved $BACKUP_DIR/$file ($(du -h "$BACKUP_DIR/$file" | cut -f1))"
fi
if [ -n "${BACKUP_S3_URL:-}" ]; then
  aws s3 cp "$tmp/$file" "$BACKUP_S3_URL/$file" ${BACKUP_S3_ENDPOINT:+--endpoint-url "$BACKUP_S3_ENDPOINT"}
  echo "Uploaded $BACKUP_S3_URL/$file"
fi
