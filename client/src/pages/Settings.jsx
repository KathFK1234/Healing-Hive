import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Trash2 } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, saveFile } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { homePath, isApplicant } from '@/lib/roles';
import { LANGUAGES, PROFESSIONAL_TYPES } from '@/lib/options';
import { Button, Card, Field, FormError, Input, Modal, PageHeader, Select, useToast } from '@/components/ui';
import { PasswordInput } from '@/components/PasswordInput';
import { IntakeNotesCard, useIntakeEnabled } from '@/components/IntakeNotes';
import { usePageTitle } from '@/hooks/usePageTitle';

const SettingsPage = () => {
  usePageTitle('Settings');
  const { user, signOut, acceptSession } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const intakeEnabled = useIntakeEnabled();
  const applied = isApplicant(user);

  const [profile, setProfile] = useState({ fullName: user.fullName, phone: user.phone || '', preferredLanguage: user.preferredLanguage || 'English' });
  const saveProfile = useMutation({
    mutationFn: () => api.patch('/auth/me', profile),
    onSuccess: (updated) => {
      queryClient.setQueryData(['me'], updated);
      toast('Profile saved');
    },
  });

  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '' });
  const savePassword = useMutation({
    mutationFn: () => api.post('/auth/change-password', passwords),
    // Other devices are signed out by the change; this one gets a new session
    onSuccess: (session) => {
      acceptSession(session);
      setPasswords({ currentPassword: '', newPassword: '' });
      toast('Password updated. Other devices are signed out');
    },
  });

  // A copy of everything kept about this person, as a file they keep
  const download = useMutation({
    mutationFn: () => api.download('/auth/me/data'),
    onSuccess: (file) => {
      saveFile(file, `healing-hive-data-${new Date().toISOString().slice(0, 10)}.json`);
      toast('Your data is downloading');
    },
  });

  const [deleting, setDeleting] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const removeAccount = useMutation({ mutationFn: () => api.post('/auth/me/delete', { password: deletePassword }) });
  const closeDelete = () => {
    if (removeAccount.isSuccess) return signOut();
    setDeleting(false);
    setDeletePassword('');
    removeAccount.reset();
  };
  const deleteError = removeAccount.error?.details?.find((detail) => detail.field === 'password')?.message;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader title="Settings" />

      <Card>
        <h2 className="text-lg">Your details</h2>
        <form className="mt-4 space-y-4" onSubmit={(event) => { event.preventDefault(); saveProfile.mutate(); }}>
          <FormError error={saveProfile.error} />
          <Field label="Name">
            {(field) => <Input {...field} required minLength={2} maxLength={80} autoComplete="name" value={profile.fullName} onChange={(event) => setProfile({ ...profile, fullName: event.target.value })} />}
          </Field>
          <Field label="Email" hint="Your email can't be changed here yet.">
            {(field) => <Input {...field} type="email" value={user.email} disabled readOnly />}
          </Field>
          <Field label="Phone (optional)" hint="For example 0712 345 678">
            {(field) => <Input {...field} type="tel" autoComplete="tel" value={profile.phone} onChange={(event) => setProfile({ ...profile, phone: event.target.value })} />}
          </Field>
          <Field label="Preferred language">
            {(field) => (
              <Select {...field} value={profile.preferredLanguage} onChange={(event) => setProfile({ ...profile, preferredLanguage: event.target.value })}>
                {LANGUAGES.map((language) => <option key={language}>{language}</option>)}
              </Select>
            )}
          </Field>
          <Button type="submit" loading={saveProfile.isPending}>Save changes</Button>
        </form>
      </Card>

      <Card>
        <h2 className="text-lg">Change password</h2>
        <form className="mt-4 space-y-4" onSubmit={(event) => { event.preventDefault(); savePassword.mutate(); }}>
          <FormError error={savePassword.error} />
          <Field label="Current password">
            {(field) => <PasswordInput {...field} required autoComplete="current-password" value={passwords.currentPassword} onChange={(event) => setPasswords({ ...passwords, currentPassword: event.target.value })} />}
          </Field>
          <p className="text-sm"><Link to="/forgot-password" className="font-semibold text-primary hover:underline">Forgot your password?</Link></p>
          <Field label="New password" hint="At least 8 characters.">
            {(field) => <PasswordInput {...field} required minLength={8} autoComplete="new-password" value={passwords.newPassword} onChange={(event) => setPasswords({ ...passwords, newPassword: event.target.value })} />}
          </Field>
          <Button type="submit" loading={savePassword.isPending} disabled={!passwords.currentPassword || passwords.newPassword.length < 8}>Update password</Button>
        </form>
      </Card>

      {user.role === 'user' ? (
        <Card className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg">{applied ? 'Your application' : 'Are you a mental health professional?'}</h2>
            <p className="text-sm text-muted-foreground">{applied ? 'See where it stands, or change something in it.' : 'Apply to be listed as a therapist or peer counsellor.'}</p>
          </div>
          <Button to={applied ? homePath(user) : '/apply'} variant="outline">{applied ? 'See my application' : 'Apply'}</Button>
        </Card>
      ) : (
        <p className="text-sm text-muted-foreground">Account type: {PROFESSIONAL_TYPES[user.role] || 'Administrator'}</p>
      )}

      {user.role === 'user' && intakeEnabled && <IntakeNotesCard />}

      <Card>
        <h2 className="text-lg">Your data</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Download a copy of everything Healing Hive keeps about you, or delete your account. Our{' '}
          <Link to="/privacy" className="font-semibold text-primary hover:underline">privacy notice</Link> explains what is kept and why.
        </p>
        <FormError error={download.error} />
        <div className="mt-4 flex flex-wrap gap-3">
          <Button variant="outline" loading={download.isPending} onClick={() => download.mutate()}>
            <Download className="h-4 w-4" aria-hidden="true" /> Download my data
          </Button>
          <Button variant="danger" onClick={() => setDeleting(true)}>
            <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete my account
          </Button>
        </div>
      </Card>

      <Button variant="outline" onClick={signOut}>Sign out</Button>

      <Modal
        open={deleting}
        onClose={closeDelete}
        title={removeAccount.isSuccess ? 'Your account has been deleted' : 'Delete your account?'}
        dirty={!removeAccount.isSuccess && deletePassword !== ''}
        footer={removeAccount.isSuccess ? (
          <Button onClick={signOut}>Go to the home page</Button>
        ) : (
          <>
            <Button variant="outline" onClick={closeDelete}>Keep my account</Button>
            <Button variant="danger" type="submit" form="delete-account" loading={removeAccount.isPending} disabled={!deletePassword}>Delete everything</Button>
          </>
        )}
      >
        {removeAccount.isSuccess ? (
          <p className="text-muted-foreground">Everything in it is gone, and we have emailed you to confirm. Take care of yourself, and you are welcome back any time.</p>
        ) : (
          <form id="delete-account" className="space-y-4" onSubmit={(event) => { event.preventDefault(); removeAccount.mutate(); }}>
            <p className="text-muted-foreground">
              This deletes your journal, mood check-ins, companion chats, reminders{intakeEnabled ? ', ratings and intake notes' : ' and ratings'} straight away, and can't be undone.
              Upcoming sessions are cancelled and the other person is told. You may want to download your data first.
            </p>
            {!deleteError && <FormError error={removeAccount.error} />}
            <Field label="Your password, to confirm" error={deleteError}>
              {(field) => <PasswordInput {...field} required autoComplete="current-password" value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} />}
            </Field>
          </form>
        )}
      </Modal>
    </div>
  );
};

export default SettingsPage;
