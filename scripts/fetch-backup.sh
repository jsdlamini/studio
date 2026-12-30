#!/bin/bash
# Copies the newest Studio backup from the server to this computer, so a lost
# server does not take the backups with it. Run it as often as you like: it does
# nothing when the newest backup is already here.
#
# Reads DEPLOY_SSH_TARGET, DEPLOY_SSH_PORT and DEPLOY_SSH_IDENTITY from .env, as
# ship.sh does. STUDIO_BACKUP_DIR and STUDIO_BACKUP_KEEP are optional.
set -euo pipefail
umask 077

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$APP_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$APP_DIR/.env"
  set +a
fi

TARGET="${DEPLOY_SSH_TARGET:-}"
DEST="${STUDIO_BACKUP_DIR:-$HOME/studio-backups}"
KEEP="${STUDIO_BACKUP_KEEP:-14}"
CONTAINER="${STUDIO_BACKUP_CONTAINER:-pdf-saas-backup}"

[ -n "$TARGET" ] || { echo "ERROR: set DEPLOY_SSH_TARGET in .env." >&2; exit 1; }
case "$KEEP" in ''|0|*[!0-9]*) echo "ERROR: STUDIO_BACKUP_KEEP must be 1 or more." >&2; exit 1 ;; esac

SSH_ARGS=(-o BatchMode=yes -o ConnectTimeout=20 -p "${DEPLOY_SSH_PORT:-22}")
[ -z "${DEPLOY_SSH_IDENTITY:-}" ] || SSH_ARGS+=(-i "$DEPLOY_SSH_IDENTITY")

mkdir -p "$DEST"
# The repository is public, and backups hold students' details.
case "$(cd "$DEST" && pwd -P)/" in
  "$(cd "$APP_DIR" && pwd -P)"/*) echo "ERROR: keep backups outside the repository." >&2; exit 1 ;;
esac

name="$(ssh "${SSH_ARGS[@]}" "$TARGET" docker exec "$CONTAINER" bash /scripts/backup.sh newest)"
case "$name" in
  20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]_[0-9][0-9][0-9][0-9]) ;;
  *) echo "ERROR: the server has no good backup yet." >&2; exit 1 ;;
esac
if [ -d "$DEST/$name" ]; then
  echo "Already here: $name"
  exit 0
fi

part="$(mktemp -d "$DEST/.part.XXXXXX")"
trap 'rm -rf "$part"' EXIT
ssh "${SSH_ARGS[@]}" "$TARGET" docker exec "$CONTAINER" tar -cf - -C "/backups/nightly/$name" database.dump files.tgz SHA256SUMS \
  | tar -xf - -C "$part"
if command -v sha256sum >/dev/null 2>&1; then
  (cd "$part" && sha256sum -c SHA256SUMS >/dev/null)
else
  (cd "$part" && shasum -a 256 -c SHA256SUMS >/dev/null)
fi
mv "$part" "$DEST/$name"
trap - EXIT
echo "Copied and checked: $DEST/$name"

# Only folders named like a backup are ever removed.
find "$DEST" -mindepth 1 -maxdepth 1 -type d -name '20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]_[0-9][0-9][0-9][0-9]' \
  | sort -r | tail -n "+$((KEEP + 1))" | while IFS= read -r old; do
  echo "Removing old copy $(basename "$old")"
  rm -rf "$old"
done
