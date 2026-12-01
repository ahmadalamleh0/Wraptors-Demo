// Sign-in for the admin with Supabase Auth: email + password, then an
// authenticator app (TOTP). Invitation only: people are created with
// scripts/cms-users.mjs invite, which writes a one-time link to a local file.
//
// The browser only collects the codes. The DATABASE decides: every call is
// refused unless the session is aal2 (the authenticator code was verified),
// still exists, and belongs to an active member (migration 9). Destructive
// actions also need a code entered in the last 10 minutes; the database then
// answers "reverify", and withFreshMfa() asks for a new code and retries.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { CONFIG } from './config';
import { AuthContext } from './authContext';
import { Modal, Notice, Spinner } from './ui';

const supabase = createClient(CONFIG.supabaseUrl, CONFIG.anonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'wraptors-cms-auth' },
});
// Set while someone who arrived through an invite or reset link still has to
// choose a password.
const PW_KEY = 'wraptors-cms-set-password';
const MIN_PASSWORD = 12;

const message = (e) => {
  const m = e?.message || String(e);
  if (/invalid login credentials/i.test(m)) return 'Email or password is not right.';
  if (/invalid totp code|invalid mfa|code.*(invalid|expired)/i.test(m)) return 'That code did not work. Wait for a new one and try again.';
  if (/expired|invalid.*(otp|token)|otp_expired/i.test(m)) return 'This link has expired or was already used. Ask the administrator for a new one.';
  return m;
};

async function verifiedTotp() {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  return (data?.totp ?? []).filter((f) => f.status === 'verified');
}

// The sign-in steps, worked out from the current session.
async function nextStep(session) {
  if (!session) return 'signIn';
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw error;
  const hasFactor = (await verifiedTotp()).length > 0;
  if (hasFactor && data.currentLevel !== 'aal2') return 'code';
  if (sessionStorage.getItem(PW_KEY)) return 'password';
  if (!hasFactor) return 'enroll';
  return 'done';
}

// One-time invite / reset link: /admin/sign-in?type=invite|recovery&token_hash=…
// Redeemed once per page load (also when React mounts twice in development).
// Resolves to an error message, or '' when there was no link or it worked.
let linkRedemption = null;
function redeemLinkOnce() {
  if (linkRedemption) return linkRedemption;
  linkRedemption = (async () => {
    const params = new URLSearchParams(window.location.search);
    const tokenHash = params.get('token_hash');
    const type = params.get('type');
    if (!tokenHash || (type !== 'invite' && type !== 'recovery')) return '';
    window.history.replaceState(null, '', window.location.pathname); // single-use; keep it out of history
    await supabase.auth.signOut({ scope: 'local' });
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) return message(error);
    sessionStorage.setItem(PW_KEY, '1');
    return '';
  })();
  return linkRedemption;
}

function CodeInput({ value, onChange, autoFocus = true, id = 'totp-code' }) {
  return (
    <input id={id} className="input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={6}
      autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))} />
  );
}

// Enrol an authenticator app: QR code + the secret for manual entry, then the
// first code. Used at first sign-in and from Account ("add another").
function EnrollTotp({ onDone, intro }) {
  const [factor, setFactor] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      try {
        // Remove half-finished enrolments first (Supabase keeps them).
        const { data } = await supabase.auth.mfa.listFactors();
        for (const f of (data?.all ?? []).filter((x) => x.factor_type === 'totp' && x.status !== 'verified')) {
          await supabase.auth.mfa.unenroll({ factorId: f.id });
        }
        const { data: e, error: err } = await supabase.auth.mfa.enroll({
          factorType: 'totp', friendlyName: `Authenticator ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
        });
        if (err) throw err;
        setFactor(e);
      } catch (e) { setError(message(e)); }
    })();
  }, []);
  const submit = async (ev) => {
    ev.preventDefault();
    setBusy(true); setError('');
    const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    setBusy(false);
    if (err) { setError(message(err)); setCode(''); return; }
    onDone();
  };
  if (!factor) return error ? <p className="field-error" role="alert">{error}</p> : <Spinner />;
  return (
    <form className="stack" onSubmit={submit}>
      {intro}
      <img src={factor.totp.qr_code} alt="QR code for your authenticator app" width="180" height="180" style={{ justifySelf: 'center', background: '#fff' }} />
      <details>
        <summary className="muted">Can&apos;t scan it? Enter this key instead</summary>
        <code style={{ wordBreak: 'break-all' }}>{factor.totp.secret}</code>
      </details>
      <div className="field">
        <label className="field-label" htmlFor="enroll-code">6-digit code from the app</label>
        <CodeInput id="enroll-code" value={code} onChange={setCode} />
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-block" disabled={busy || code.length !== 6}>Confirm</button>
    </form>
  );
}

function CodeForm({ onDone, submitLabel = 'Continue' }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (ev) => {
    ev.preventDefault();
    setBusy(true); setError('');
    try {
      const [factor] = await verifiedTotp();
      if (!factor) throw new Error('No authenticator is set up for this account.');
      const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
      if (err) throw err;
      setBusy(false);
      onDone();
    } catch (e) { setBusy(false); setError(message(e)); setCode(''); }
  };
  return (
    <form className="stack" onSubmit={submit}>
      <div className="field">
        <label className="field-label" htmlFor="totp-code">6-digit code from your authenticator app</label>
        <CodeInput value={code} onChange={setCode} />
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-block" disabled={busy || code.length !== 6}>{submitLabel}</button>
    </form>
  );
}

function PasswordForm({ onDone, submitLabel = 'Save password' }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (ev) => {
    ev.preventDefault();
    if (pw.length < MIN_PASSWORD) { setError(`Use at least ${MIN_PASSWORD} characters.`); return; }
    if (pw !== pw2) { setError('The two passwords are different.'); return; }
    setBusy(true); setError('');
    const { error: err } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (err) { setError(message(err)); return; }
    onDone();
  };
  return (
    <form className="stack" onSubmit={submit}>
      <div className="field">
        <label className="field-label" htmlFor="new-password">New password</label>
        <input id="new-password" className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
        <p className="field-hint">At least {MIN_PASSWORD} characters. A password manager can make one.</p>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="new-password-2">Type it again</label>
        <input id="new-password-2" className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-block" disabled={busy}>{submitLabel}</button>
    </form>
  );
}

function SignInFlow({ step, refresh, linkError }) {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const signIn = async (ev) => {
    ev.preventDefault();
    setBusy(true); setError('');
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password: pw });
    setBusy(false);
    if (err) { setError(message(err)); return; }
    setPw('');
    refresh();
  };
  const cancel = async () => { sessionStorage.removeItem(PW_KEY); await supabase.auth.signOut({ scope: 'local' }); refresh(); };

  let title = 'Sign in';
  let body;
  if (step === 'loading') body = <Spinner />;
  else if (step === 'signIn') {
    body = (
      <form className="stack" onSubmit={signIn}>
        {linkError && <Notice tone="error">{linkError}</Notice>}
        <div className="field">
          <label className="field-label" htmlFor="email">Email</label>
          <input id="email" className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="password">Password</label>
          <input id="password" className="input" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </div>
        {error && <p className="field-error" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || !email || !pw}>Sign in</button>
        <p className="field-hint">Forgot your password or lost your authenticator? Ask the administrator for a reset link.</p>
      </form>
    );
  } else if (step === 'code') {
    title = 'Two-step verification';
    body = <CodeForm onDone={refresh} />;
  } else if (step === 'password') {
    title = 'Choose a password';
    body = <PasswordForm onDone={() => { sessionStorage.removeItem(PW_KEY); refresh(); }} />;
  } else if (step === 'enroll') {
    title = 'Set up two-step verification';
    body = <EnrollTotp onDone={refresh} intro={<p className="muted">The CMS needs an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, …). Scan the code, then enter the 6 digits it shows.</p>} />;
  }
  return (
    <div className="admin-center">
      <div className="card signin-card">
        <h1 className="signin-title">Wraptors CMS</h1>
        <h2 style={{ fontSize: '1rem' }}>{title}</h2>
        {body}
        {step !== 'signIn' && step !== 'loading' && <button type="button" className="btn btn-sm btn-ghost" onClick={cancel}>Cancel and sign out</button>}
      </div>
    </div>
  );
}

function AccountModal({ onClose }) {
  const [view, setView] = useState('menu');
  const [factors, setFactors] = useState(null);
  const [done, setDone] = useState('');
  useEffect(() => { verifiedTotp().then(setFactors).catch(() => setFactors([])); }, [view]);
  return (
    <Modal title="Account" onClose={onClose}>
      {done && <Notice tone="success">{done}</Notice>}
      {view === 'menu' && (
        <div className="stack">
          <p className="muted">Authenticators: {factors ? factors.length : '…'}. Adding a second one (another phone, or a password manager) means a lost phone doesn&apos;t lock you out.</p>
          <button type="button" className="btn" onClick={() => { setDone(''); setView('enroll'); }}>Add another authenticator</button>
          <button type="button" className="btn" onClick={() => { setDone(''); setView('password'); }}>Change password</button>
        </div>
      )}
      {view === 'enroll' && <EnrollTotp onDone={() => { setDone('Authenticator added.'); setView('menu'); }} />}
      {view === 'password' && <PasswordForm onDone={() => { setDone('Password changed.'); setView('menu'); }} />}
    </Modal>
  );
}

function ReverifyModal({ onDone, onCancel }) {
  return (
    <Modal title="Confirm it's you" onClose={onCancel}>
      <p className="muted">This action needs a fresh code from your authenticator app.</p>
      <CodeForm onDone={onDone} submitLabel="Confirm" />
    </Modal>
  );
}

export default function SupabaseAuthProvider({ children }) {
  const [session, setSession] = useState(undefined);
  const [step, setStep] = useState('loading');
  const [linkError, setLinkError] = useState('');
  const [account, setAccount] = useState(false);
  const [reverify, setReverify] = useState(null); // { resolve, reject }

  const refresh = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    setSession(data.session);
    try { setStep(await nextStep(data.session)); } catch (e) { setLinkError(message(e)); setStep('signIn'); }
  }, []);

  useEffect(() => {
    let live = true;
    redeemLinkOnce().then((err) => {
      if (!live) return;
      if (err) setLinkError(err);
      refresh();
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'SIGNED_OUT') { setSession(null); setStep('signIn'); }
      else if (event === 'TOKEN_REFRESHED') setSession(s);
    });
    return () => { live = false; sub.subscription.unsubscribe(); };
  }, [refresh]);

  const getToken = useCallback(async () => (await supabase.auth.getSession()).data.session?.access_token ?? null, []);
  const withFreshMfa = useCallback(async (op) => {
    try {
      return await op();
    } catch (e) {
      if (!e?.reverify) throw e;
      await new Promise((resolve, reject) => setReverify({ resolve, reject: () => reject(e) }));
      return op();
    }
  }, []);
  const signOut = useCallback(async () => {
    sessionStorage.removeItem(PW_KEY);
    await supabase.auth.signOut({ scope: 'local' });
    setSession(null); setStep('signIn');
  }, []);

  const signedIn = step === 'done' && Boolean(session);
  const value = useMemo(() => ({
    status: step === 'loading' ? 'loading' : signedIn ? 'signedIn' : 'signedOut',
    getToken,
    signOut,
    openAccount: () => setAccount(true),
    displayName: session?.user?.email ?? '',
    withFreshMfa,
    mode: 'supabase',
    renderSignIn: () => <SignInFlow step={step} refresh={refresh} linkError={linkError} />,
  }), [step, signedIn, getToken, signOut, session, withFreshMfa, refresh, linkError]);

  return (
    <AuthContext.Provider value={value}>
      {children}
      {account && <AccountModal onClose={() => setAccount(false)} />}
      {reverify && (
        <ReverifyModal
          onDone={() => { const r = reverify; setReverify(null); r.resolve(); }}
          onCancel={() => { const r = reverify; setReverify(null); r.reject(); }}
        />
      )}
    </AuthContext.Provider>
  );
}
