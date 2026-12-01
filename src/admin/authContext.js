import { createContext, useContext } from 'react';

// { status, getToken, signOut, openAccount, displayName, withFreshMfa, mode,
//   renderSignIn? (Supabase Auth), renderTestSignIn? (local testing) }
export const AuthContext = createContext(null);
export const useCmsAuth = () => useContext(AuthContext);
