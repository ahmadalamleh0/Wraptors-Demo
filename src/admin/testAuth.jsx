// LOCAL TESTING ONLY. Imported behind import.meta.env.DEV, so it is never part
// of a production build. Lets the admin run against the local test database
// (supabase/tests + the local API stand-in) as different kinds of user. The
// tokens are unsigned and only that local stand-in accepts them; a real
// Supabase project rejects them.
import { useCallback, useMemo, useState } from 'react';
import { AuthContext } from './authContext';

const TEST_USERS = {
  admin: { sub: 'user_testadmin1', label: 'Test admin (MFA verified)', fva: [1, 1] },
  editor: { sub: 'user_testeditor1', label: 'Test SEO editor (MFA verified)', fva: [1, 1] },
  editorNoMfa: { sub: 'user_testeditor1', label: 'Test SEO editor WITHOUT MFA', fva: [1, -1] },
  stranger: { sub: 'user_teststranger1', label: 'Signed-in non-member', fva: [1, 1] },
};
const KEY = 'cms-test-identity';
const encode = (claims) => `test.${btoa(JSON.stringify(claims)).replace(/=+$/, '')}`;

export default function TestAuthProvider({ children }) {
  const [who, setWho] = useState(() => sessionStorage.getItem(KEY));
  // Re-render after the stored MFA age changes (the token reads it at call time).
  const [, setMfaAge] = useState(0);
  const user = who ? TEST_USERS[who] : null;

  const choose = useCallback((id) => {
    if (id) sessionStorage.setItem(KEY, id); else sessionStorage.removeItem(KEY);
    sessionStorage.setItem(`${KEY}-age`, '1');
    setMfaAge(1);
    setWho(id);
  }, []);
  // Reads the stored age at call time, so a retry after "verifying" uses it.
  const getToken = useCallback(async () => {
    if (!user) return null;
    const age = Number(sessionStorage.getItem(`${KEY}-age`) ?? 1);
    return encode({ sub: user.sub, role: 'authenticated', fva: [user.fva[0], user.fva[1] < 0 ? -1 : age] });
  }, [user]);
  const withFreshMfa = useCallback(async (op) => {
    try {
      return await op();
    } catch (e) {
      if (!e?.reverify) throw e;
      // Stand-in for Clerk's verification dialog.
      if (!window.confirm('TEST: confirm your second factor again?')) throw e;
      sessionStorage.setItem(`${KEY}-age`, '0');
      setMfaAge(0);
      await new Promise((r) => setTimeout(r, 0));
      return op();
    }
  }, []);
  const value = useMemo(() => ({
    status: user ? 'signedIn' : 'signedOut',
    getToken,
    signOut: () => choose(null),
    openAccount: () => {},
    displayName: user?.label ?? '',
    withFreshMfa,
    mode: 'test',
    testBanner: 'Local test mode: stand-in sign-in and local database. Nothing here is live.',
    renderTestSignIn: () => (
      <div className="admin-center">
        <div className="card signin-card">
          <h1 className="signin-title">Wraptors CMS</h1>
          <p className="muted">Local test sign-in. Not part of a production build.</p>
          <div className="stack">
            {Object.entries(TEST_USERS).map(([id, u]) => (
              <button key={id} type="button" className="btn btn-block" onClick={() => choose(id)}>{u.label}</button>
            ))}
          </div>
        </div>
      </div>
    ),
    // Lets the tests make the second factor "old" to exercise reverification.
    ageMfa: (minutes) => { sessionStorage.setItem(`${KEY}-age`, String(minutes)); setMfaAge(minutes); },
  }), [user, getToken, choose, withFreshMfa]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
