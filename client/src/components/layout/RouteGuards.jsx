import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { homePath } from '@/lib/roles';
import { Spinner, ErrorState } from '@/components/ui';
import { AppLayout } from './AppLayout';
import { PublicLayout } from './PublicLayout';
import { ConsentGate } from './ConsentGate';
import { ServiceUnavailable } from './ServiceNotice';
import { isOutage } from '@/lib/apiError';

function AuthGate({ children }) {
  const { loading, error, retry } = useAuth();
  if (loading) return <Spinner className="min-h-screen" />;
  if (isOutage(error)) return <ServiceUnavailable onRetry={retry} />;
  if (error && error.status !== 401) {
    return <div className="mx-auto max-w-md p-6 pt-24"><ErrorState error={error} onRetry={retry} /></div>;
  }
  return children;
}

// Pages that need an account. Sends people to sign in, then back to where they
// were going. `roles` limits a page to certain kinds of account; `allow` does
// the same with a test of the account, for rules a role alone can't say.
export function Protected({ roles, allow }) {
  const { user } = useAuth();
  const location = useLocation();
  return (
    <AuthGate>
      {!user
        ? <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
        : (roles && !roles.includes(user.role)) || (allow && !allow(user))
          ? <Navigate to={homePath(user)} replace />
          // Settings stays open, so someone can download or delete instead of agreeing
          : <AppLayout>{user.needsConsent && location.pathname !== '/settings' ? <ConsentGate /> : <Outlet />}</AppLayout>}
    </AuthGate>
  );
}

// What a signed-in person can still read before agreeing to the privacy notice
const OPEN_BEFORE_CONSENT = ['/help', '/privacy'];

// Pages anyone can open (directory, nuggets, events, help). Signed-in people
// see them inside their own space; visitors see the public site around them.
// Signed in, booking, saving and joining need agreement to the privacy notice
// first, so it is asked for here too (Help and the notice itself stay open).
export function Open() {
  const { user } = useAuth();
  const location = useLocation();
  const path = location.pathname.replace(/\/+$/, '') || '/';
  return (
    <AuthGate>
      {user
        ? <AppLayout>{user.needsConsent && !OPEN_BEFORE_CONSENT.includes(path) ? <ConsentGate /> : <Outlet />}</AppLayout>
        : <PublicLayout><div className="container max-w-4xl py-12 sm:py-16"><Outlet /></div></PublicLayout>}
    </AuthGate>
  );
}

// Sign in, sign up and the landing page: no use to someone already signed in.
export function GuestOnly() {
  const { user } = useAuth();
  const location = useLocation();
  return (
    <AuthGate>
      {user ? <Navigate to={location.state?.from || homePath(user)} replace /> : <Outlet />}
    </AuthGate>
  );
}
