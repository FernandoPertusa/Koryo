#!/usr/bin/env bash
# Copies the mini's Postgres dumps to this machine (a Mac on the same tailnet), so they survive
# losing the mini. Run by launchd every few hours; a run with the mini unreachable just fails.
#
# Nothing is deleted to match the mini: if its backups were wiped, this copy stays intact.
# Rotation here is by count only, so it never drops below LOCAL_KEEP_* files.
set -euo pipefail
umask 077

REMOTE="${REMOTE:-mini-ts}"
REMOTE_DIR="${REMOTE_DIR:-/home/ferna/koryo-backups}"
# `ssh mini` lands in Windows, so rsync on the far end runs through wsl
REMOTE_RSYNC="${REMOTE_RSYNC:-wsl rsync}"
LOCAL_DIR="${LOCAL_DIR:-$HOME/KoryoBackups}"
LOCAL_KEEP_DAILY="${LOCAL_KEEP_DAILY:-30}"
LOCAL_KEEP_WEEKLY="${LOCAL_KEEP_WEEKLY:-26}"

echo "$(date '+%F %T') pulling from $REMOTE"
for kind in daily weekly; do
  mkdir -p "$LOCAL_DIR/$kind"
  rsync -rt -e 'ssh -o BatchMode=yes -o ConnectTimeout=20' --rsync-path="$REMOTE_RSYNC" \
    "$REMOTE:$REMOTE_DIR/$kind/" "$LOCAL_DIR/$kind/"
done

prune() {
  local files
  files="$(ls -1t "$1"/koryo-*.sql.gz 2>/dev/null || true)"
  if [ -n "$files" ]; then printf '%s\n' "$files" | tail -n +"$(($2 + 1))" | xargs rm -f --; fi
}
prune "$LOCAL_DIR/daily" "$LOCAL_KEEP_DAILY"
prune "$LOCAL_DIR/weekly" "$LOCAL_KEEP_WEEKLY"

newest="$(ls -1t "$LOCAL_DIR"/daily/koryo-*.sql.gz 2>/dev/null | head -1 || true)"
echo "$(date '+%F %T') ok, newest: ${newest##*/}"
