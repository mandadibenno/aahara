// Off-site backup helper for the nightly GitHub Actions job (ops/backup). Authenticated with its own
// BACKUP_SECRET, separate from CRON_SECRET and from any user session. It can only:
//   - "urls":   hand out 10-minute download links for named files in the two private buckets, and
//   - "report": record how the night's backup went, for Admin → AI → Storage.
// It never lists, changes or deletes files, and never touches table data (the job reads the database
// through its own read-only role).
import { env, HttpError, json, readJson, serve, timingSafeEqual } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";

const BUCKETS = new Set(["food-photos", "medical-documents"]);
const PATH = /^[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,200}$/;

serve(async (req) => {
  const got = req.headers.get("x-backup-secret") ?? "";
  if (!got || !timingSafeEqual(got, env("BACKUP_SECRET"))) throw new HttpError(401, "Unauthorized.");
  const body = await readJson<{ action?: string; bucket?: string; paths?: string[]; report?: Record<string, unknown> }>(req);
  const a = adminClient();

  if (body.action === "urls") {
    if (!body.bucket || !BUCKETS.has(body.bucket)) throw new HttpError(400, "Unknown bucket.");
    const paths = (body.paths ?? []).filter((p) => typeof p === "string" && PATH.test(p));
    if (!paths.length || paths.length > 100) throw new HttpError(400, "Send 1 to 100 file paths.");
    const { data, error } = await a.storage.from(body.bucket).createSignedUrls(paths, 600);
    if (error) throw error;
    return json(req, { urls: (data ?? []).map((d) => ({ path: d.path, url: d.signedUrl, error: d.error })) });
  }

  if (body.action === "report") {
    const r = body.report ?? {};
    const num = (k: string) => (typeof r[k] === "number" && Number.isFinite(r[k]) ? r[k] as number : null);
    const { error } = await a.from("backup_runs").insert({
      ok: r.ok === true,
      kind: r.kind === "full" ? "full" : "incremental",
      db_bytes: num("db_bytes"), files: num("files"), file_bytes: num("file_bytes"),
      tables_checked: num("tables_checked"), mismatches: num("mismatches"),
      note: typeof r.note === "string" ? r.note.slice(0, 300) : null,
      run_url: typeof r.run_url === "string" && r.run_url.startsWith("https://github.com/") ? r.run_url.slice(0, 300) : null,
    });
    if (error) throw error;
    return json(req, { recorded: true });
  }

  throw new HttpError(400, "Unknown action.");
});
