import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Button, Card, FormError } from '@/components/ui';
import { ConsentCheckbox } from '@/components/ConsentCheckbox';
import { usePageTitle } from '@/hooks/usePageTitle';

// Shown in place of a signed-in page to an account that has not agreed to the
// current privacy notice: one made before there was one, or before it last
// changed. Help, the notice itself and Settings (to download or delete
// instead) stay open.
export function ConsentGate() {
  usePageTitle('Our privacy notice');
  const queryClient = useQueryClient();
  const [agreed, setAgreed] = useState(false);
  const agree = useMutation({
    mutationFn: () => api.post('/auth/me/consent', { consent: true }),
    onSuccess: (user) => queryClient.setQueryData(['me'], user),
  });

  return (
    <div className="mx-auto max-w-xl">
      <Card>
        <h1 className="text-2xl">Before you carry on</h1>
        <p className="mt-3 text-muted-foreground">
          We have written down what Healing Hive keeps about you, why, and who else receives it. Please read our privacy notice, then agree to carry on.
        </p>
        <p className="mt-3 text-muted-foreground">
          If you would rather not, you can <Link to="/settings" className="font-semibold text-primary hover:underline">download your data or delete your account</Link> instead.
        </p>
        <form className="mt-6 space-y-5" onSubmit={(event) => { event.preventDefault(); agree.mutate(); }}>
          <FormError error={agree.error} />
          <ConsentCheckbox checked={agreed} onChange={setAgreed} />
          <Button type="submit" disabled={!agreed} loading={agree.isPending}>Agree and carry on</Button>
        </form>
      </Card>
    </div>
  );
}
