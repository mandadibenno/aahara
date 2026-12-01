# Deployment: GitHub Pages and GitHub Actions

## 1. Repository

1. Create a repository on GitHub (for example `aahara`). The free plan serves GitHub Pages only from **public** repositories; with GitHub Pro, Pages also works for private ones. The code contains no keys and no health data either way.
2. Push this folder:
   ```bash
   git remote add origin https://github.com/<user>/aahara.git
   git push -u origin main
   ```

## 2. Pages

**Settings → Pages → Build and deployment → Source: GitHub Actions.**

## 3. Variables and secrets

**Settings → Secrets and variables → Actions.**

Variables (public values):

| Name | Value |
|---|---|
| `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` |
| `VITE_VAPID_PUBLIC_KEY` | from `scripts/gen-vapid.ts` |
| `VITE_CUSTOM_DOMAIN` | optional, e.g. `health.example.in` |
| `SUPABASE_PROJECT_REF` | your project ref (for the Supabase deploy workflow) |

Secrets:

| Name | Used by |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | Deploy Supabase workflow ([create a token](https://supabase.com/dashboard/account/tokens)) |
| `SUPABASE_DB_PASSWORD` | Deploy Supabase workflow |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | Android release workflow (optional) |

The Anthropic key and other function secrets live in Supabase, not GitHub (see [Supabase setup](supabase-setup.md)).

## 4. Workflows

| Workflow | Trigger | What it does |
|---|---|---|
| `ci.yml` | every push and PR | Food-table check, core and Row Level Security tests, type-check, lint, web tests, production build, `npm audit`, Deno check and lint, Android unit tests and debug APK |
| `deploy-web.yml` | push to `main` | Runs CI, then builds with your variables and deploys to Pages. Refuses to build with a secret key |
| `deploy-supabase.yml` | manual | Runs CI, then `supabase db push` and `supabase functions deploy` |
| `android-release.yml` | tag `sync-v*` | Signed release APK attached to a GitHub Release |
| `codeql.yml` | push, PR, weekly | CodeQL security analysis |
| `dependabot.yml` | weekly / monthly | Dependency update PRs for npm, Actions and Gradle |

## 5. Custom domain and HTTPS

1. Set the `VITE_CUSTOM_DOMAIN` variable. The build writes a `CNAME` file and uses `/` as the base path.
2. At your DNS provider, add a `CNAME` record from your subdomain to `<user>.github.io`.
3. **Settings → Pages → Custom domain**: enter it and tick **Enforce HTTPS** once the certificate is issued.
4. Add the new URL to Supabase **Auth → URL configuration** and to the `APP_ORIGINS` function secret.

## 6. SPA routing

GitHub Pages has no server-side rewrites. The build copies `index.html` to `404.html`, so deep links such as `/plan/2026-12-02` load the app, and the router takes over. The service worker also serves the app shell for navigations once installed.
