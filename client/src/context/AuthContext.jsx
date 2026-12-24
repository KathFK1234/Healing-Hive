import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, tokenStore } from '@/lib/api';
import { worthRetrying } from '@/lib/apiError';
import { TOKEN_KEY, accountOf } from '@/lib/tokenStore';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const [token, setToken] = useState(() => tokenStore.get());

  // The signed-in person always comes from the server, never from a stored
  // copy, so a role change (for example being approved as a therapist) shows up.
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api.get('/auth/me'),
    enabled: !!token,
    staleTime: 5 * 60 * 1000,
    retry: (count, error) => error.status !== 401 && worthRetrying(error) && count < 2,
  });

  // The session ran out on its own. Stay in the app so that, after signing in
  // again, the person lands back on the page they were using.
  const expire = useCallback(() => {
    tokenStore.set(null);
    setToken(null);
    queryClient.clear();
  }, [queryClient]);

  // The person chose to sign out. Reload to the landing page so nothing of
  // theirs is left in memory, and the next person to sign in on this device
  // starts fresh instead of being sent to wherever the last person was.
  const signOut = useCallback(() => {
    tokenStore.set(null);
    window.location.assign(import.meta.env.BASE_URL);
  }, []);

  // api.js fires this when the server says the session is no longer valid.
  useEffect(() => {
    window.addEventListener('hh:signed-out', expire);
    return () => window.removeEventListener('hh:signed-out', expire);
  }, [expire]);

  // Another tab signed out, or signed in, and every tab sends the session
  // that is stored. So this one follows: otherwise it would go on showing one
  // person's pages while saving what is written there to another's account.
  useEffect(() => {
    const follow = (event) => {
      if (event.key !== TOKEN_KEY && event.key !== null) return;
      const stored = tokenStore.get();
      if (!stored) return expire();
      // The same person with a new session (they changed their password there)
      // keeps their place; for anyone else nothing of the last person stays
      if (accountOf(stored) !== accountOf(token)) queryClient.clear();
      setToken(stored);
    };
    window.addEventListener('storage', follow);
    return () => window.removeEventListener('storage', follow);
  }, [token, expire, queryClient]);

  // api.js fires this when the server wants agreement to the privacy notice
  // first: the account, fetched again, then says so and the notice is shown.
  useEffect(() => {
    const recheck = () => queryClient.invalidateQueries({ queryKey: ['me'] });
    window.addEventListener('hh:consent-needed', recheck);
    return () => window.removeEventListener('hh:consent-needed', recheck);
  }, [queryClient]);

  const value = useMemo(() => {
    const accept = ({ token: newToken, user }) => {
      // A link from an email can sign someone in over another person: nothing
      // loaded for that person may be left for this one
      if (token && queryClient.getQueryData(['me'])?._id !== user._id) queryClient.removeQueries();
      tokenStore.set(newToken);
      queryClient.setQueryData(['me'], user);
      setToken(newToken);
      return user;
    };
    const acceptOrWait = (answer) => (answer.token ? accept(answer) : answer);
    return {
      user: token ? me.data ?? null : null,
      loading: !!token && me.isPending,
      error: token && me.isError ? me.error : null,
      retry: me.refetch,
      login: async (credentials) => accept(await api.post('/auth/login', credentials)),
      // Where the email has to be confirmed first, signing up answers
      // { status: 'check-email', message } and nobody is signed in yet
      register: async (details) => acceptOrWait(await api.post('/auth/register', details)),
      registerProfessional: async (details) => acceptOrWait(await api.post('/auth/register-professional', details)),
      // Used by the password reset page, which gets a session back like sign-in does
      acceptSession: accept,
      signOut,
    };
  }, [token, me.data, me.isPending, me.isError, me.error, me.refetch, queryClient, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
