// Sign-in for the admin. Production: Clerk (invite-only, MFA required in the
// Clerk dashboard and again enforced by the database). Local testing: a
// stand-in picker, compiled into development builds only.
import { lazy, Suspense, useCallback, useMemo } from 'react';
import { ClerkProvider, useAuth, useClerk, useReverification, useUser } from '@clerk/react';
import { useNavigate } from 'react-router-dom';
import { CONFIG } from './config';
import { REVERIFICATION_HINT } from './api';
import { AuthContext } from './authContext';

const TestAuthProvider = import.meta.env.DEV ? lazy(() => import('./testAuth.jsx')) : null;

function ClerkBridge({ children }) {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { user } = useUser();
  const { signOut, openUserProfile } = useClerk();
  // Runs an operation; if the database asks for a fresh second factor, Clerk
  // shows its verification dialog and the operation is retried once verified.
  const verified = useReverification(async (op) => {
    try {
      return await op();
    } catch (e) {
      if (e?.reverify) return REVERIFICATION_HINT;
      throw e;
    }
  });
  const withFreshMfa = useCallback(async (op) => verified(op), [verified]);
  const stableGetToken = useCallback(() => getToken(), [getToken]);
  const value = useMemo(() => ({
    status: !isLoaded ? 'loading' : isSignedIn ? 'signedIn' : 'signedOut',
    getToken: stableGetToken,
    signOut: () => signOut({ redirectUrl: '/admin/sign-in' }),
    openAccount: () => openUserProfile(),
    displayName: user?.fullName || user?.primaryEmailAddress?.emailAddress || '',
    withFreshMfa,
    mode: 'clerk',
  }), [isLoaded, isSignedIn, stableGetToken, signOut, openUserProfile, user, withFreshMfa]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function AuthProvider({ children }) {
  const navigate = useNavigate();
  if (CONFIG.testAuth && TestAuthProvider) {
    return <Suspense fallback={null}><TestAuthProvider>{children}</TestAuthProvider></Suspense>;
  }
  return (
    <ClerkProvider
      publishableKey={CONFIG.clerkKey}
      routerPush={(to) => navigate(to.replace(/^\/admin/, '') || '/')}
      routerReplace={(to) => navigate(to.replace(/^\/admin/, '') || '/', { replace: true })}
      signInUrl="/admin/sign-in"
      signInFallbackRedirectUrl="/admin/"
      afterSignOutUrl="/admin/sign-in"
    >
      <ClerkBridge>{children}</ClerkBridge>
    </ClerkProvider>
  );
}
