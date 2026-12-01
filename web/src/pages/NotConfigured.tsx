export function NotConfigured() {
  return (
    <div className="main stack stack-lg" style={{ paddingTop: 48 }}>
      <h1>Aahara isn't connected to a backend yet</h1>
      <p className="muted">
        This build has no Supabase project configured, so there is nothing to show. The app never displays sample data in place of your own.
      </p>
      <div className="card stack">
        <h2>To connect it</h2>
        <ol className="stack" style={{ paddingLeft: 20, margin: 0 }}>
          <li>Create a Supabase project and apply the migrations (see <code>docs/supabase-setup.md</code>).</li>
          <li>Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> in <code>web/.env.local</code> (local) or as GitHub Actions variables (deployment).</li>
          <li>Rebuild the app.</li>
        </ol>
      </div>
    </div>
  );
}
