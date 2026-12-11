#!/usr/bin/env bash
# Nightly dump of every database in the Koryo Postgres container (Koryo, master and Umami),
# plus roles. Keeps KEEP_DAILY daily dumps and KEEP_WEEKLY Sunday dumps, and mirrors them to
# MIRROR_DIR (on the mini: the Windows disk, outside the WSL virtual disk and Docker volumes).
#
# Restore into an empty Postgres 17:  gunzip -c <dump>.sql.gz | psql -U koryo -d postgres
set -euo pipefail
umask 077

PG_CONTAINER="${PG_CONTAINER:-koryo-postgres}"
PG_USER="${PG_USER:-koryo}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/koryo-backups}"
MIRROR_DIR="${MIRROR_DIR:-}"
KEEP_DAILY="${KEEP_DAILY:-14}"
KEEP_WEEKLY="${KEEP_WEEKLY:-8}"
MIN_BYTES="${MIN_BYTES:-4096}"

mkdir -p "$BACKUP_DIR/daily" "$BACKUP_DIR/weekly"
stamp="$(date +%Y%m%d-%H%M%S)"
name="koryo-$stamp.sql.gz"
tmp="$BACKUP_DIR/daily/.$name.partial"
trap 'rm -f "$tmp"' EXIT

docker exec "$PG_CONTAINER" pg_dumpall -U "$PG_USER" --clean --if-exists | gzip -9 > "$tmp"
gzip -t "$tmp"
size="$(stat -c %s "$tmp")"
if [ "$size" -lt "$MIN_BYTES" ]; then
  echo "Dump is only $size bytes; refusing to keep it" >&2
  exit 1
fi
# The dump ends with this line only if pg_dumpall finished
if ! gunzip -c "$tmp" | tail -n 5 | grep -q 'PostgreSQL database cluster dump complete'; then
  echo "Dump is incomplete" >&2
  exit 1
fi
mv "$tmp" "$BACKUP_DIR/daily/$name"
if [ "$(date +%u)" = 7 ]; then cp "$BACKUP_DIR/daily/$name" "$BACKUP_DIR/weekly/$name"; fi

# Rotation: newest first, drop everything past the limit
prune() {
  local files
  # An empty folder makes ls fail, which pipefail would turn into a failed backup
  files="$(ls -1t "$1"/koryo-*.sql.gz 2>/dev/null || true)"
  if [ -n "$files" ]; then printf '%s\n' "$files" | tail -n +"$(($2 + 1))" | xargs -r rm -f --; fi
}
prune "$BACKUP_DIR/daily" "$KEEP_DAILY"
prune "$BACKUP_DIR/weekly" "$KEEP_WEEKLY"

if [ -n "$MIRROR_DIR" ]; then
  mkdir -p "$MIRROR_DIR"
  # --delete keeps the mirror rotated too; only koryo dumps live there
  # -rt, not -a: the Windows disk can't hold Linux owners and modes
  rsync -rt --delete --include='*/' --include='koryo-*.sql.gz' --exclude='*' \
    "$BACKUP_DIR/daily" "$BACKUP_DIR/weekly" "$MIRROR_DIR/"
fi

echo "Backed up $name ($size bytes)"
