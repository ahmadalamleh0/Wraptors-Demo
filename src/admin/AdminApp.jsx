import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { SignIn } from '@clerk/react';
import { CONFIGURED } from './config';
import { createApi } from './api';
import { AuthProvider } from './auth';
import { useCmsAuth } from './authContext';
import Layout from './Layout';
import Dashboard from './pages/Dashboard';
import ContentList from './pages/ContentList';
import Editor from './pages/Editor';
import Redirects from './pages/Redirects';
import Media from './pages/Media';
import Publish from './pages/Publish';
import Activity from './pages/Activity';
import { Modal, Notice, Spinner } from './ui';
import { AppContext } from './context';

function SignInPage() {
  const auth = useCmsAuth();
  if (auth.status === 'signedIn') return <Navigate to="/" replace />;
  // Local testing only (testAuth.jsx, not in production builds).
  if (auth.renderTestSignIn) return auth.renderTestSignIn();
  // Supabase Auth (supabaseAuth.jsx): password, authenticator setup or code.
  if (auth.renderSignIn) return auth.renderSignIn();
  return (
    <div className="admin-center">
      <div className="signin-wrap">
        <h1 className="signin-title">Wraptors CMS</h1>
        <SignIn routing="path" path="/admin/sign-in" fallbackRedirectUrl="/admin/" />
      </div>
    </div>
  );
}

// Shown to SEO editors before every publish (administrators publish directly).
function PublishConfirm({ onCancel, onConfirm }) {
  return (
    <Modal title="Before you publish" onClose={onCancel}
      footer={<>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={onConfirm}>Confirm Publish</button>
      </>}>
      <div className="stack">
        <p>This will deploy your changes to the live website and consume approximately 15 Netlify credits.
          These credits come from the monthly allowance shared by all 13 of our Netlify websites.</p>
        <p>Please make sure you&apos;ve previewed and reviewed your changes. We recommend publishing completed batches
          of work rather than individual edits.</p>
        <p className="muted">You can publish up to 2 times a day.</p>
        <p><strong>Are you sure you want to continue?</strong></p>
      </div>
    </Modal>
  );
}

function NoAccess({ access, onSignOut }) {
  let message = 'This account has not been given access to the CMS. Ask the administrator to add you.';
  if (access?.member && access.active === false) message = 'Your CMS access has been switched off. Ask the administrator if this is a mistake.';
  else if (access?.member && !access.mfaOk) message = 'Two-step verification is required. Sign out and sign in again with your authenticator app.';
  return (
    <div className="admin-center">
      <div className="card signin-card">
        <h1 className="signin-title">No access</h1>
        <p>{message}</p>
        <button type="button" className="btn" onClick={onSignOut}>Sign out</button>
      </div>
    </div>
  );
}

// Asks the database who this is before showing any protected screen.
function Protected() {
  const auth = useCmsAuth();
  // getToken and withFreshMfa are stable for a signed-in session.
  const { getToken, withFreshMfa, status } = auth;
  const api = useMemo(() => createApi(getToken), [getToken]);
  const [access, setAccess] = useState(undefined);
  const [error, setError] = useState(null);
  const location = useLocation();

  const loadAccess = useCallback(() => {
    setError(null);
    api.rpc('get_my_cms_access').then(setAccess).catch((e) => setError(e.message));
  }, [api]);
  useEffect(() => {
    if (status !== 'signedIn') return undefined;
    let live = true;
    api.rpc('get_my_cms_access').then((a) => { if (live) { setAccess(a); setError(null); } })
      .catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [status, api]);

  const run = useCallback((op) => withFreshMfa(op), [withFreshMfa]);
  // Resolves true when the publish may go ahead. SEO editors confirm first.
  const [publishAsk, setPublishAsk] = useState(null);
  const confirmPublish = useCallback(() => (access?.role === 'admin'
    ? Promise.resolve(true)
    : new Promise((resolve) => setPublishAsk({ resolve }))), [access]);
  const answerPublish = (yes) => { publishAsk?.resolve(yes); setPublishAsk(null); };
  const value = useMemo(() => (access?.role ? { api, access, role: access.role, isAdmin: access.role === 'admin', run, refreshAccess: loadAccess, confirmPublish } : null),
    [api, access, run, loadAccess, confirmPublish]);

  if (status === 'loading') return <div className="admin-center"><Spinner /></div>;
  if (status === 'signedOut') return <Navigate to="/sign-in" replace state={{ from: location.pathname }} />;
  if (error) return <div className="admin-center"><Notice tone="error" title="The CMS could not be reached">{error}<p><button type="button" className="btn" onClick={loadAccess}>Try again</button></p></Notice></div>;
  if (access === undefined) return <div className="admin-center"><Spinner /></div>;
  if (!access.role) return <NoAccess access={access} onSignOut={auth.signOut} />;

  return (
    <AppContext.Provider value={value}>
      <Layout>
        <Routes>
          <Route index element={<Dashboard />} />
          <Route path="content/:type" element={<ContentList />} />
          <Route path="content/:type/new" element={<Editor isNew />} />
          <Route path="content/:type/:id" element={<Editor />} />
          <Route path="redirects" element={<Redirects />} />
          <Route path="media" element={<Media />} />
          <Route path="publish" element={<Publish />} />
          <Route path="activity" element={<Activity />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
      {publishAsk && <PublishConfirm onCancel={() => answerPublish(false)} onConfirm={() => answerPublish(true)} />}
    </AppContext.Provider>
  );
}

export default function AdminApp() {
  if (!CONFIGURED) {
    return (
      <div className="admin-center">
        <Notice tone="error" title="The CMS is not configured">
          This build is missing VITE_CMS_SUPABASE_URL or VITE_CMS_SUPABASE_ANON_KEY.
          See docs/cms/setup.md.
        </Notice>
      </div>
    );
  }
  return (
    <AuthProvider>
      <Routes>
        <Route path="sign-in/*" element={<SignInPage />} />
        <Route path="*" element={<Protected />} />
      </Routes>
    </AuthProvider>
  );
}
