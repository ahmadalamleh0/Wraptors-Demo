import { createContext, useContext } from 'react';

// { api, access, role, isAdmin, run, refreshAccess } for signed-in members.
// `run(op)` performs a change and handles "verify your second factor again".
export const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);
