#!/bin/bash
# Saves one backup of the Agilitas Brand Intelligence database per day and keeps the latest 30.
#   backup-database.sh            back up now, unless today's backup exists
#   backup-database.sh --now      back up now and replace today's backup
#   backup-database.sh --install  run by itself every day (macOS)
# Settings: AGILITAS_BACKUP_DATABASE (name or address), AGILITAS_BACKUP_DIR, AGILITAS_BACKUP_KEEP.
set -euo pipefail
umask 077
export PATH="/opt/homebrew/opt/postgresql@16/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export LC_ALL=en_US.UTF-8

database="${AGILITAS_BACKUP_DATABASE:-${DATABASE_URL:?Set AGILITAS_BACKUP_DATABASE or DATABASE_URL}}"
folder="${AGILITAS_BACKUP_DIR:-$HOME/Agilitas Brand Intelligence Backups}"
keep="${AGILITAS_BACKUP_KEEP:-30}"
[[ "$keep" =~ ^[1-9][0-9]*$ ]] || { echo "AGILITAS_BACKUP_KEEP must be a whole number above 0." >&2; exit 1; }

if [[ "${1:-}" == "--install" ]]; then
  # macOS stops scheduled jobs from reading Documents, so the job runs its own copy.
  home="$HOME/Library/Application Support/Agilitas Brand Intelligence"
  job="$HOME/Library/LaunchAgents/local.agilitas.backup.plist"
  mkdir -p "$home" "$folder" "$(dirname "$job")"
  install -m 700 "$0" "$home/backup-database.sh"
  rm -f "$job"
  plutil -create xml1 "$job"
  plutil -insert Label -string local.agilitas.backup "$job"
  plutil -insert ProgramArguments -json '[]' "$job"
  plutil -insert ProgramArguments.0 -string /bin/bash "$job"
  plutil -insert ProgramArguments.1 -string "$home/backup-database.sh" "$job"
  plutil -insert EnvironmentVariables -json '{}' "$job"
  plutil -insert EnvironmentVariables.AGILITAS_BACKUP_DATABASE -string "$database" "$job"
  plutil -insert EnvironmentVariables.AGILITAS_BACKUP_DIR -string "$folder" "$job"
  plutil -insert EnvironmentVariables.AGILITAS_BACKUP_KEEP -string "$keep" "$job"
  # At 13:00, or on waking if the Mac was asleep. Also at login, in case it was off.
  plutil -insert StartCalendarInterval -json '{"Hour":13,"Minute":0}' "$job"
  plutil -insert RunAtLoad -bool true "$job"
  plutil -insert StandardOutPath -string "$folder/backup.log" "$job"
  plutil -insert StandardErrorPath -string "$folder/backup.log" "$job"
  launchctl bootout "gui/$(id -u)/local.agilitas.backup" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$job"
  echo "Installed. Backups go to $folder every day at 13:00."
  exit 0
fi

mkdir -p "$folder"
file="$folder/agilitas-$(date +%F).dump"
part="$file.part"
finish() {
  status=$?
  rm -f "$part"
  if (( status )); then
    echo "$(date '+%F %T') FAILED"
    osascript -e 'display notification "The daily database backup failed. See backup.log in Agilitas Brand Intelligence Backups." with title "Agilitas Brand Intelligence"' >/dev/null 2>&1 || true
  fi
}
trap finish EXIT

if [[ -s "$file" && "${1:-}" != "--now" ]]; then exit 0; fi
# Right after login, Postgres can need a moment to start.
for _ in {1..30}; do pg_isready -q -d "$database" && break; sleep 2; done
pg_dump --no-password --format=custom --file="$part" "$database"
pg_restore --file=/dev/null "$part"
mv -f "$part" "$file"
echo "$(date '+%F %T') saved $(basename "$file") ($(( $(stat -f %z "$file" 2>/dev/null || stat -c %s "$file") / 1024 )) KB)"
# Oldest first by the date in the name, so only this script's own files are removed.
files=("$folder"/agilitas-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].dump)
for (( i = 0; i < ${#files[@]} - keep; i++ )); do rm -f "${files[i]}"; done
