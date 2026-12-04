#!/usr/bin/env bash
# Ojas off-site backup: database dump + uploaded files, verified, then encrypted.
# Runs nightly in a private GitHub repository (see docs/backups.md). Nothing here holds a secret;
# everything sensitive arrives in environment variables from GitHub's encrypted secrets.
#
# Required environment:
#   PGCONN          libpq connection string WITHOUT the password (read-only role ojas_backup, via the pooler)
#   PGPASSWORD      that role's password
#   AGE_RECIPIENT   public key the backups are encrypted to (the private key is kept offline by the owner)
#   BACKUP_URL      https://<ref>.supabase.co/functions/v1/backup
#   BACKUP_SECRET   secret for that function
# Optional:
#   FILES_SINCE     ISO time; only files changed after it are fetched (empty = all files)
#   OUT             output folder (default ./out)
set -euo pipefail
umask 077

OUT=${OUT:-$PWD/out}
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$OUT" "$WORK/files"
STAMP=$(date -u +%Y-%m-%dT%H%MZ)
PG_IMAGE=postgres:17
SCHEMAS="'public','auth','storage'"

pg() { docker run --rm --network host -e PGPASSWORD -v "$WORK:/work" "$PG_IMAGE" "$@"; }
log() { echo "[$(date -u +%H:%M:%S)] $*"; }

# Exact row count of every table in the backed-up schemas, as "schema.table<TAB>count".
COUNT_SQL="select table_schema||'.'||table_name, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
  from information_schema.tables where table_schema in ($SCHEMAS) and table_type = 'BASE TABLE' order by 1"

log "counting rows before the dump"
pg psql "$PGCONN" -X -v ON_ERROR_STOP=1 -tA -F $'\t' -c "$COUNT_SQL" > "$WORK/counts_before.tsv"

log "dumping the database"
pg pg_dump "$PGCONN" -Fc -Z 6 -n public -n auth -n storage --no-owner --no-privileges -f /work/db.dump
pg psql "$PGCONN" -X -v ON_ERROR_STOP=1 -tA -F $'\t' -c "$COUNT_SQL" > "$WORK/counts_after.tsv"

# ---- Verify: restore into a scratch PostgreSQL 17 and compare every table's row count ----
log "restoring into a scratch database to verify"
docker rm -f ojas-verify >/dev/null 2>&1 || true
docker run -d --name ojas-verify -e POSTGRES_PASSWORD=verify -p 127.0.0.1:55432:5432 "$PG_IMAGE" >/dev/null
for _ in $(seq 1 60); do docker exec ojas-verify pg_isready -U postgres -q && break; sleep 1; done
sleep 2
VERIFY="host=127.0.0.1 port=55432 user=postgres dbname=postgres"
# Stand-ins for the roles and extensions Supabase provides, so the dump restores cleanly.
PGPASSWORD=verify pg psql "$VERIFY" -X -q -v ON_ERROR_STOP=1 -c "
  do \$\$ declare r text; begin
    foreach r in array array['anon','authenticated','service_role','authenticator','supabase_auth_admin','supabase_storage_admin','supabase_admin','dashboard_user','pgsodium_keyiduser','supabase_read_only_user'] loop
      if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
    end loop; end \$\$;
  create schema if not exists extensions; create schema if not exists vault;
  create extension if not exists pgcrypto with schema extensions; create extension if not exists \"uuid-ossp\" with schema extensions;" >/dev/null
# Objects that need Supabase-only extensions (pg_net, pg_cron, Vault) can't be created in plain PostgreSQL;
# those errors are expected. What matters is that every table and every row comes back.
PGPASSWORD=verify pg pg_restore -d "$VERIFY" --no-owner --no-privileges /work/db.dump 2> "$WORK/restore_errors.log" || true
PGPASSWORD=verify pg psql "$VERIFY" -X -v ON_ERROR_STOP=1 -tA -F $'\t' -c "$COUNT_SQL" > "$WORK/counts_restored.tsv"
docker rm -f ojas-verify >/dev/null

# A table passes when its restored count lies between the counts taken just before and just after the dump.
read -r TABLES MISMATCHES < <(awk -F'\t' '
  FILENAME ~ /before/ { b[$1] = $2; next }
  FILENAME ~ /after/ { a[$1] = $2; next }
  { r[$1] = $2 }
  END {
    n = 0; bad = 0
    for (t in b) {
      n++; lo = b[t] < a[t] ? b[t] : a[t]; hi = b[t] < a[t] ? a[t] : b[t]
      if (!(t in r) || r[t] + 0 < lo + 0 || r[t] + 0 > hi + 0) { bad++; print "MISMATCH " t " source=" b[t] "/" a[t] " restored=" (t in r ? r[t] : "missing") > "/dev/stderr" }
    }
    print n, bad
  }' "$WORK/counts_before.tsv" "$WORK/counts_after.tsv" "$WORK/counts_restored.tsv")
log "verified $TABLES tables, $MISMATCHES mismatches, $(grep -c '^pg_restore: error' "$WORK/restore_errors.log" || true) expected extension errors"

# ---- Files: fetch new or changed files through short-lived signed links ----
log "listing files${FILES_SINCE:+ changed since $FILES_SINCE}"
WHERE="bucket_id in ('food-photos','medical-documents')"
[ -n "${FILES_SINCE:-}" ] && WHERE="$WHERE and coalesce(updated_at, created_at) > '$FILES_SINCE'::timestamptz"
pg psql "$PGCONN" -X -v ON_ERROR_STOP=1 -tA -F $'\t' -c "select bucket_id, name, coalesce(metadata->>'size','0'), coalesce(metadata->>'eTag','') from storage.objects where $WHERE order by 1, 2" > "$WORK/files.tsv"
FILES=$(wc -l < "$WORK/files.tsv" | tr -d ' ')
FILE_FAIL=0
for bucket in food-photos medical-documents; do
  awk -F'\t' -v b="$bucket" '$1 == b { print $2 }' "$WORK/files.tsv" > "$WORK/paths.txt"
  split -l 100 "$WORK/paths.txt" "$WORK/batch." 2>/dev/null || true
  for batch in "$WORK"/batch.*; do
    [ -s "$batch" ] || continue
    body=$(jq -Rn --arg b "$bucket" '{action: "urls", bucket: $b, paths: [inputs]}' < "$batch")
    curl -fsS -X POST "$BACKUP_URL" -H "Content-Type: application/json" -H "x-backup-secret: $BACKUP_SECRET" -d "$body" > "$WORK/urls.json"
    while IFS=$'\t' read -r path url; do
      mkdir -p "$WORK/files/$bucket/$(dirname "$path")"
      if [ -z "$url" ] || ! curl -fsS --retry 3 -o "$WORK/files/$bucket/$path" "$url"; then FILE_FAIL=$((FILE_FAIL + 1)); fi
    done < <(jq -r '.urls[] | [.path, (.url // "")] | @tsv' "$WORK/urls.json")
    rm -f "$batch"
  done
done
# Every downloaded file must have the size the database says it has.
SIZE_BAD=0
while IFS=$'\t' read -r bucket name size _etag; do
  f="$WORK/files/$bucket/$name"
  if [ ! -f "$f" ] || [ "$(stat -c %s "$f")" != "$size" ]; then SIZE_BAD=$((SIZE_BAD + 1)); fi
done < "$WORK/files.tsv"
FILE_BYTES=$(du -sb "$WORK/files" | cut -f1)
(cd "$WORK/files" && find . -type f -print0 | sort -z | xargs -0 -r sha256sum) > "$WORK/files/SHA256SUMS"
log "fetched $FILES files ($FILE_BYTES bytes), $FILE_FAIL download failures, $SIZE_BAD size mismatches"

# ---- Encrypt. Only encrypted files leave this machine. ----
DB_BYTES=$(stat -c %s "$WORK/db.dump")
cp "$WORK"/counts_*.tsv "$WORK/files.tsv" "$WORK/restore_errors.log" "$WORK/files/" 2>/dev/null || true
age -r "$AGE_RECIPIENT" -o "$OUT/ojas-db-$STAMP.dump.age" "$WORK/db.dump"
tar -C "$WORK/files" -cf - . | gzip -6 | age -r "$AGE_RECIPIENT" -o "$OUT/ojas-files-$STAMP.tar.gz.age"
(cd "$OUT" && sha256sum ./*.age > "SHA256SUMS-$STAMP.txt")

OK=true
[ "$MISMATCHES" = "0" ] && [ "$TABLES" -gt 0 ] && [ "$FILE_FAIL" = "0" ] && [ "$SIZE_BAD" = "0" ] || OK=false
jq -n --argjson ok "$OK" --argjson db "$DB_BYTES" --argjson files "$FILES" --argjson fb "$FILE_BYTES" \
  --argjson tables "$TABLES" --argjson mm "$MISMATCHES" --arg kind "$([ -n "${FILES_SINCE:-}" ] && echo incremental || echo full)" \
  --arg note "files failed $FILE_FAIL, size mismatches $SIZE_BAD" \
  '{ok: $ok, kind: $kind, db_bytes: $db, files: $files, file_bytes: $fb, tables_checked: $tables, mismatches: $mm, note: $note}' > "$OUT/summary.json"
cat "$OUT/summary.json"
$OK
