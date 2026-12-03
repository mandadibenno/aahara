import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, Route, Routes, useNavigate } from "react-router";
import { HeartHandshake, ShieldCheck, Sparkles } from "../components/icons.tsx";
import { Logo } from "../components/brand.tsx";
import { supabase } from "../lib/supabase.ts";
import { appUrl } from "../env.ts";
import { Alert, Button, Field } from "../components/ui.tsx";
import { useAuth } from "../auth/AuthProvider.tsx";

export function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return "Use at least 10 characters.";
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw)) return "Include upper- and lower-case letters and a number.";
  return null;
}

function Frame({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth-brand hero">
        <Logo size={34} />
        <div className="stack" style={{ ["--gap" as string]: "14px" }}>
          <p className="display auth-tagline">Vitality,<br />in rhythm.</p>
          <p className="muted" style={{ maxWidth: "34ch" }}>An AI health companion for two: Indian meal plans, effortless food logging, reports in plain language and gentle daily rituals.</p>
        </div>
        <ul className="auth-points small">
          <li><Sparkles size={16} aria-hidden /> Plans that adapt to your real progress</li>
          <li><HeartHandshake size={16} aria-hidden /> Built for couples, private by default</li>
          <li><ShieldCheck size={16} aria-hidden /> Your health data stays yours</li>
        </ul>
      </aside>
      <div className="auth-form">
        <div className="stack stack-lg" style={{ width: "100%", maxWidth: 400 }}>
          <div className="auth-mobile-logo"><Logo size={30} /></div>
          <div className="stack" style={{ ["--gap" as string]: "6px" }}>
            <h1>{title}</h1>
            {sub && <p className="muted">{sub}</p>}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

function SignIn() {
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (err) setError(err.message.includes("Email not confirmed") ? "Please verify your email first. Check your inbox for the link." : "Email or password is incorrect.");
    else nav("/", { replace: true });
  }
  return (
    <Frame title="Welcome back" sub="Your plans, logs and reports, ready when you are.">
      <form className="stack" onSubmit={submit} noValidate>
        <Field label="Email">{(id) => <input id={id} className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label="Password">{(id) => <input id={id} className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        {error && <Alert tone="bad">{error}</Alert>}
        <Button type="submit" block loading={busy}>Sign in</Button>
      </form>
      <div className="row between small">
        <Link to="/auth/forgot">Forgot password?</Link>
        <Link to="/auth/signup">Create an account</Link>
      </div>
    </Frame>
  );
}

function SignUp() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = passwordProblem(password);
    if (problem) return setError(problem);
    if (!name.trim()) return setError("Tell us what to call you.");
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { emailRedirectTo: appUrl("auth/callback"), data: { display_name: name.trim().slice(0, 80) } },
    });
    setBusy(false);
    if (err) setError(err.message);
    else setSent(true);
  }
  if (sent) {
    return (
      <Frame title="Check your email" sub={`We sent a verification link to ${email}. Open it on this device to finish signing up.`}>
        <Link className="btn secondary block" to="/auth">Back to sign in</Link>
      </Frame>
    );
  }
  return (
    <Frame title="Create your account" sub="Each person gets their own private account. You can link with your partner later.">
      <form className="stack" onSubmit={submit} noValidate>
        <Field label="Your name">{(id) => <input id={id} className="input" autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="Email">{(id) => <input id={id} className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label="Password" hint="At least 10 characters with upper- and lower-case letters and a number.">
          {(id) => <input id={id} className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        {error && <Alert tone="bad">{error}</Alert>}
        <Button type="submit" block loading={busy}>Create account</Button>
      </form>
      <p className="small muted center">Already have an account? <Link to="/auth">Sign in</Link></p>
    </Frame>
  );
}

function Forgot() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: appUrl("auth/reset") });
    setBusy(false);
    setSent(true); // Same message either way, so the form can't be used to discover accounts.
  }
  return (
    <Frame title="Reset your password" sub="We'll email you a link to choose a new one.">
      {sent ? (
        <Alert tone="good">If an account exists for {email}, a reset link is on its way.</Alert>
      ) : (
        <form className="stack" onSubmit={submit}>
          <Field label="Email">{(id) => <input id={id} className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          <Button type="submit" block loading={busy}>Send reset link</Button>
        </form>
      )}
      <Link to="/auth" className="small">Back to sign in</Link>
    </Frame>
  );
}

function Reset() {
  const nav = useNavigate();
  const { session } = useAuth();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = passwordProblem(password);
    if (problem) return setError(problem);
    setBusy(true);
    const { error: err } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (err) setError(err.message);
    else nav("/", { replace: true });
  }
  if (!session) {
    return (
      <Frame title="Reset link expired" sub="Open the latest email link again, or request a new one.">
        <Link className="btn secondary block" to="/auth/forgot">Request a new link</Link>
      </Frame>
    );
  }
  return (
    <Frame title="Choose a new password">
      <form className="stack" onSubmit={submit}>
        <Field label="New password" hint="At least 10 characters with upper- and lower-case letters and a number.">
          {(id) => <input id={id} className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        {error && <Alert tone="bad">{error}</Alert>}
        <Button type="submit" block loading={busy}>Save password</Button>
      </form>
    </Frame>
  );
}

function Callback() {
  const nav = useNavigate();
  const { session, loading } = useAuth();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (loading) return;
    if (session) nav("/", { replace: true });
    else {
      const t = setTimeout(() => setFailed(true), 4000);
      return () => clearTimeout(t);
    }
  }, [session, loading, nav]);
  return (
    <Frame title={failed ? "That link didn't work" : "Verifying…"} sub={failed ? "It may have expired or been used already. Sign in, or sign up again to get a new link." : undefined}>
      {failed ? <Link className="btn primary block" to="/auth">Sign in</Link> : <span className="spinner" />}
    </Frame>
  );
}

export function AuthPage() {
  return (
    <Routes>
      <Route index element={<SignIn />} />
      <Route path="signup" element={<SignUp />} />
      <Route path="forgot" element={<Forgot />} />
      <Route path="reset" element={<Reset />} />
      <Route path="callback" element={<Callback />} />
    </Routes>
  );
}
