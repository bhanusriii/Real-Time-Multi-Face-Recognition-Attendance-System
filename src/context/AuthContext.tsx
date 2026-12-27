import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import {
  AuthUser,
  fetchAuthSetupStatus,
  fetchCurrentUserApi,
  loginApi,
  logoutApi,
  bootstrapInitialAdminApi,
  clearStoredClientSession,
} from '../services/api.ts';

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isAdmin: boolean;
  isFaculty: boolean;
  hasAdminSetup: boolean;
  login: (identifier: string, password: string) => Promise<AuthUser>;
  bootstrapAdmin: (payload: {
    setup_token: string;
    name: string;
    username: string;
    email: string;
    password: string;
  }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [hasAdminSetup, setHasAdminSetup] = useState<boolean>(true);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const refreshSession = useCallback(async () => {
    setIsLoading(true);
    try {
      const setup = await fetchAuthSetupStatus().catch(() => ({ hasAdmin: true }));
      setHasAdminSetup(setup.hasAdmin);

      const session = await fetchCurrentUserApi();
      setUser(session.user);
    } catch {
      clearStoredClientSession();
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    const handleExpired = () => {
      setUser(null);
    };
    window.addEventListener('lbrce:auth-expired', handleExpired);
    return () => window.removeEventListener('lbrce:auth-expired', handleExpired);
  }, []);

  const login = useCallback(async (identifier: string, password: string): Promise<AuthUser> => {
    const res = await loginApi(identifier, password);
    setUser(res.user);
    setHasAdminSetup(true);
    return res.user;
  }, []);

  const bootstrapAdmin = useCallback(
    async (payload: {
      setup_token: string;
      name: string;
      username: string;
      email: string;
      password: string;
    }): Promise<AuthUser> => {
      const res = await bootstrapInitialAdminApi(payload);
      setUser(res.user);
      setHasAdminSetup(true);
      return res.user;
    },
    []
  );

  const logout = useCallback(async () => {
    await logoutApi();
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: Boolean(user),
        isAdmin: user?.role === 'admin',
        isFaculty: user?.role === 'faculty',
        hasAdminSetup,
        login,
        bootstrapAdmin,
        logout,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
