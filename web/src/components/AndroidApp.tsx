import { useState } from "react";
import { Download, Smartphone } from "./icons.tsx";
import { Alert, Button } from "./ui.tsx";
import { dismissedUpdate, dismissUpdate, formatMb, installedAndroidVersion, isAndroidDevice, updateAvailable, useAndroidRelease } from "../lib/androidApp.ts";

/** Download / update block for the Settings page. Always shows the real latest release. */
export function AndroidAppDownload() {
  const release = useAndroidRelease();
  const installed = installedAndroidVersion();
  const latest = release.data;
  if (release.isLoading) return <p className="small muted">Checking for the latest Android app…</p>;
  if (release.isError) return <p className="small muted">Couldn't check the latest Android app right now. {release.error instanceof Error ? release.error.message : ""}</p>;
  if (!latest) return <p className="small muted">No Android release is published yet.</p>;
  const update = updateAvailable(installed, latest);
  return (
    <div className="stack" style={{ ["--gap" as string]: "8px" }}>
      <p className="small">
        <span className="bold">Ojas for Android {latest.version}</span>
        <span className="muted"> · {formatMb(latest.size)}{installed ? ` · installed: ${installed}` : ""}</span>
      </p>
      {installed && !update && <p className="small muted">You have the latest version.</p>}
      <div className="row">
        <a className={`btn ${update || (!installed && isAndroidDevice()) ? "primary" : "secondary"} sm`} href={latest.url} rel="noopener">
          <Download size={16} aria-hidden /> {update ? `Update to ${latest.version}` : installed ? "Download again" : "Download the Android app"}
        </a>
        {isAndroidDevice() && <a className="btn secondary sm" href="aahara://sync"><Smartphone size={16} aria-hidden /> Open watch sync</a>}
      </div>
      <p className="xs muted">Installs over the previous version: you stay signed in and keep your settings and Health Connect permissions. If Android asks, allow installs from your browser.</p>
    </div>
  );
}

/** App-wide notice inside the Android app when a newer APK is out. Dismissible per version. */
export function AndroidUpdateBanner() {
  const installed = installedAndroidVersion();
  const release = useAndroidRelease(!!installed);
  const [dismissed, setDismissed] = useState(dismissedUpdate);
  const latest = release.data;
  if (!updateAvailable(installed, latest) || !latest || dismissed === latest.version) return null;
  return (
    <div className="app-banner">
      <Alert tone="info" title={`Ojas for Android ${latest.version} is available`}>
        <div className="stack" style={{ ["--gap" as string]: "10px" }}>
          <span className="small">You have {installed}. Updating keeps you signed in and keeps your watch permissions.</span>
          <div className="row">
          <a className="btn primary sm" href={latest.url} rel="noopener"><Download size={16} aria-hidden /> Update</a>
          <Button size="sm" variant="secondary" onClick={() => { dismissUpdate(latest.version); setDismissed(latest.version); }}>Later</Button>
          </div>
        </div>
      </Alert>
    </div>
  );
}
