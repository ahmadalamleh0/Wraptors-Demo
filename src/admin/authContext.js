import { createContext, useContext } from 'react';

// { status, getToken, signOut, openAccount, displayName, withFreshMfa, mode }
export const AuthContext = createContext(null);
export const useCmsAuth = () => useContext(AuthContext);
