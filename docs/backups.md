# Backups and restore (ojas-staging)

Supabase's Free plan keeps no backups, and its database backups never include uploaded files. Ojas
therefore runs its own nightly, encrypted, verified backup. Your PC is not involved: the job runs on
GitHub's servers, and the app never depends on it.

## How it works

| Piece | Where | What it can do |
|---|---|---|
| `ojas_backup` database role | ojas-staging | Read only (`pg_read_all_data`, read-only transactions, 3 connections). Cannot change anything. |
| `backup` Edge Function | ojas-staging | With `BACKUP_SECRET` only: 10-minute download links for named files in the two private buckets, and recording a backup result. It can't list, change or delete. |
| Workflow `backup.yml` | Private repo `mandadibenno/ojas-backups` | Runs `ops/backup/backup.sh` from this repo every night at 03:00 IST. |
| Encryption key | `Documents\Ojas backup key\ojas-backup-key.txt` on your PC, **plus a copy you keep elsewhere** | Only this key can open a backup. GitHub only has the public half. |

Every night the job:

1. Counts the rows of every table in the `public`, `auth` and `storage` schemas.
2. Dumps those schemas with `pg_dump` (PostgreSQL 17, compressed custom format).
3. **Verifies** the dump: restores it into a scratch PostgreSQL 17 and checks that every table has the row count it had at the time of the dump. Errors about Supabase-only extensions (pg_net, pg_cron, Vault) are expected in plain PostgreSQL and are logged; table data must match exactly.
4. Downloads uploaded files: all files on Sundays (and on manual runs), otherwise files changed since the last good backup. Each file's size is checked against Supabase's record, and SHA-256 checksums are stored.
5. Encrypts the dump and the files with [age](https://age-encryption.org) and keeps only the encrypted files, for 90 days.
6. Reports the result to **Me → AI administration → Storage → Backups**. GitHub also e-mails you if a run fails.

Not backed up: Vault secrets and Edge Function secrets (recreate them from [staging.md](staging.md)), and the schema history (it is in Git: `supabase/migrations`).

## Keep the key safe

Copy `ojas-backup-key.txt` to a password manager (as a secure note) or an encrypted USB drive. If you
lose every copy, no backup can be opened by anyone, including you. Don't commit it, e-mail it or paste it into chat.

## Run a backup now

GitHub → `mandadibenno/ojas-backups` → Actions → **Ojas backup** → Run workflow. Or:

```powershell
gh workflow run backup.yml -R mandadibenno/ojas-backups
```

## Restore

You need: the key file, `gh` signed in, Docker Desktop, and `age` (`winget install FiloSottile.age`).

1. Download and decrypt the backup you want. `<run id>` is a placeholder: take it from the Actions page or `gh run list -R mandadibenno/ojas-backups`.

   ```powershell
   gh run download <run id> -R mandadibenno/ojas-backups -D restore
   cd restore\ojas-backup-<run id>
   age -d -i "$HOME\Documents\Ojas backup key\ojas-backup-key.txt" -o db.dump (Get-ChildItem ojas-db-*.dump.age).Name
   age -d -i "$HOME\Documents\Ojas backup key\ojas-backup-key.txt" -o files.tar.gz (Get-ChildItem ojas-files-*.tar.gz.age).Name
   ```

2. **Look inside without touching Supabase** (a local scratch database, deleted afterwards):

   ```powershell
   docker run -d --name ojas-restore -e POSTGRES_PASSWORD=restore -p 127.0.0.1:55432:5432 postgres:17
   docker cp db.dump ojas-restore:/db.dump
   docker exec ojas-restore pg_restore -U postgres -d postgres --no-owner --no-privileges /db.dump
   docker exec -it ojas-restore psql -U postgres -c "select count(*) from public.food_logs"
   docker rm -f ojas-restore
   ```

   (Errors about pg_net, pg_cron or Vault here are expected.)

3. **Restore into Supabase after data loss.** Restore into a *new* Supabase project, check it, then point the app at it. Never restore over a project that still has data you need.
   1. Create a project, then apply the schema: `npx -y supabase@3.4.0 db push --remote=<new project ref>` (the ref is a placeholder).
   2. Load the data. In the new project's dashboard → Connect, copy the **session pooler** connection string. Then:

      ```powershell
      docker run --rm -v "${PWD}:/r" postgres:17 pg_restore --data-only --no-owner --no-privileges -n public -n auth -n storage -f /r/data.sql /r/db.dump
      docker run --rm -v "${PWD}:/r" postgres:17 psql "<session pooler connection string>" -v ON_ERROR_STOP=1 -c "set session_replication_role = replica" -f /r/data.sql
      ```

   3. Put the files back: extract `files.tar.gz`. It has a `food-photos` and a `medical-documents` folder. Upload each folder's contents to the bucket of the same name, keeping the paths (`<user id>/<file>`), with `npx -y supabase@3.4.0 storage cp -r food-photos ss:///food-photos --experimental` and the same for `medical-documents`. Check the files against `SHA256SUMS`.
   4. Set the secrets from [staging.md](staging.md) on the new project, deploy the functions, and change `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for the website.

## Tested

- Dump with the `ojas_backup` role through the pooler, and a scratch restore of it: tested on 4 Dec 2026 (120 tables).
- The `backup` function refuses requests without its secret and rejects paths outside `<user id>/<file>`.
- The full nightly run in GitHub and decryption with the key: see the first run's result under Admin → Storage → Backups.
