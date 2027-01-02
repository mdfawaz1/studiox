#!/usr/bin/env bash
#
# Shared tiered-retention logic (disaster-recovery-automation tasks 5.1,
# 5.2, 5.3) — a pure function so it can be unit-tested against synthetic
# filenames (see ../retention_policy_check.sh) instead of only ever
# being exercised against real backup files. Sourced by backup.sh and
# backup_volumes.sh; this file is never run directly.
#
# Policy: every backup less than DAILY_DAYS old is kept regardless of
# which day it was taken. Past that window, keep only the oldest
# surviving backup per ISO calendar week, for WEEKLY_WEEKS weeks beyond
# the daily window. Anything older than that is deleted. See
# docs/disaster-recovery.md.
#
# Backup filenames already encode a UTC timestamp in the form
# YYYYMMDD_HHMMSSZ, optionally prefixed by "<label>_" (e.g.
# "20261101_030000Z.sql.gz.enc" or "uploads_20261101_030000Z.tar.gz.enc")
# — no separate manifest of "which backups are the weekly ones" needs to
# be maintained; the keep-set is computed fresh from whatever files
# exist each time this runs.

# retention_extract_epoch <path>
# Echoes the UTC epoch seconds for the timestamp embedded in the
# basename. Returns non-zero (and prints nothing) if the basename
# doesn't contain one.
retention_extract_epoch() {
  local path="$1"
  local base
  base="$(basename "${path}")"
  if [[ "${base}" =~ ([0-9]{4})([0-9]{2})([0-9]{2})_([0-9]{2})([0-9]{2})([0-9]{2})Z ]]; then
    local y="${BASH_REMATCH[1]}" mo="${BASH_REMATCH[2]}" d="${BASH_REMATCH[3]}"
    local h="${BASH_REMATCH[4]}" mi="${BASH_REMATCH[5]}" s="${BASH_REMATCH[6]}"
    date -u -d "${y}-${mo}-${d} ${h}:${mi}:${s}" +%s
  else
    return 1
  fi
}

# retention_iso_week <epoch-seconds>
# Echoes the ISO year-week (e.g. "2026-47") for the given epoch.
retention_iso_week() {
  date -u -d "@$1" +%G-%V
}

# retention_to_delete <daily-days> <weekly-weeks> <now-epoch> <file...>
# Prints, one per line, which of the given files should be deleted
# under the tiered policy above. A file whose basename doesn't contain
# a recognizable timestamp is silently skipped (never deleted) rather
# than guessed at.
retention_to_delete() {
  local daily_days="$1"; shift
  local weekly_weeks="$1"; shift
  local now_epoch="$1"; shift

  local daily_cutoff=$(( now_epoch - daily_days * 86400 ))
  local far_cutoff=$(( now_epoch - (daily_days + weekly_weeks * 7) * 86400 ))

  declare -A week_keeper_file
  declare -A week_keeper_epoch

  local f epoch week
  for f in "$@"; do
    epoch="$(retention_extract_epoch "${f}")" || continue

    if [ "${epoch}" -ge "${daily_cutoff}" ]; then
      continue
    fi

    if [ "${epoch}" -lt "${far_cutoff}" ]; then
      echo "${f}"
      continue
    fi

    week="$(retention_iso_week "${epoch}")"
    if [ -z "${week_keeper_file[${week}]:-}" ]; then
      week_keeper_file["${week}"]="${f}"
      week_keeper_epoch["${week}"]="${epoch}"
    elif [ "${epoch}" -lt "${week_keeper_epoch[${week}]}" ]; then
      # This file is older than the current keeper for its week — it
      # becomes the new keeper, and the old keeper is now excess.
      echo "${week_keeper_file[${week}]}"
      week_keeper_file["${week}"]="${f}"
      week_keeper_epoch["${week}"]="${epoch}"
    else
      echo "${f}"
    fi
  done
}

# prune_local <file...>
# Keeps only the newest BACKUP_LOCAL_KEEP (default 3) of the given files on
# this host. The long tiered history lives in S3: keeping it here as well
# fills the disk. Names carry the timestamp, so name order is age order.
prune_local() {
  local keep="${BACKUP_LOCAL_KEEP:-3}"
  [ "$#" -gt "${keep}" ] || return 0
  printf '%s\n' "$@" | sort -r | tail -n +"$((keep + 1))" | while IFS= read -r f; do rm -f "${f}"; done
}

# prune_s3 <s3-prefix>
# Applies the tiered policy to what is actually stored under the prefix.
# A listing failure prunes nothing.
prune_s3() {
  local prefix="$1" listing stale
  listing="$(aws s3 ls "${prefix}" | awk '{print $4}')" || return 0
  # shellcheck disable=SC2086 # backup names never contain spaces
  retention_to_delete 14 12 "$(date -u +%s)" ${listing} | while IFS= read -r stale; do
    [ -n "${stale}" ] || continue
    aws s3 rm "${prefix}${stale}" >/dev/null 2>&1 || echo "[$(date -u +%FT%TZ)] could not delete ${prefix}${stale}" >&2
  done
}
