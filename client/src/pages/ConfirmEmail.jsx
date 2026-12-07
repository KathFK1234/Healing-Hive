import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { homePath } from '@/lib/roles';
import { Button, Field, FormError } from '@/components/ui';
import { AuthShell } from '@/components/AuthShell';
import { PasswordInput } from '@/components/PasswordInput';
import { usePageTitle } from '@/hooks/usePageTitle';

// Where the link in the sign-up email leads. Asking for the password chosen
// at sign-up means a link can only make the account of whoever chose it.
const ConfirmEmail = () => {
  usePageTitle('Finish creating your account');
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const { acceptSession } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');

  const finish = useMutation({
    mutationFn: () => api.post('/auth/confirm-email', { token, password }),
    onSuccess: (session) => navigate(homePath(acceptSession(session)), { replace: true }),
  });
  const passwordError = finish.error?.details?.find((detail) => detail.field === 'password')?.message;

  return (
    <AuthShell
      title="Finish creating your account"
      description="Enter the password you chose when you signed up. That shows the link is yours, and your account is ready."
      footer={<p>Link not working? <Link to="/signup" className="font-semibold text-primary hover:underline">Sign up again</Link></p>}
    >
      <form className="space-y-5" noValidate onSubmit={(event) => { event.preventDefault(); finish.mutate(); }}>
        {!passwordError && <FormError error={finish.error} />}
        <Field label="Password" error={passwordError}>
          {(field) => <PasswordInput {...field} required autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />}
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={finish.isPending} disabled={!password}>Create my account</Button>
      </form>
    </AuthShell>
  );
};

export default ConfirmEmail;
