import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CalendarCheck, CalendarDays, ExternalLink, FileText, Inbox, NotebookPen } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { isUpcoming, isLive } from '@/lib/sessions';
import { Button, Card, Chip, ConfirmModal, EmptyState, Field, FormError, Modal, PageHeader, QueryState, Section, Textarea, useToast } from '@/components/ui';
import { ProfessionalForm } from '@/components/ProfessionalForm';
import { CertificateFile, VerificationSteps } from '@/components/Verification';
import { useAuth } from '@/context/AuthContext';
import { RatingSummary } from '@/components/Stars';
import { useClock } from '@/hooks/useClock';
import { usePageTitle } from '@/hooks/usePageTitle';
import { JoinButton, SessionActions, SessionCard } from './Sessions';
import { IntakeNoteButton, useIntakeEnabled, useSharedIntake } from '@/components/IntakeNotes';

const calendarMessages = {
  cancelled: 'Google Calendar was not connected, because the Google sign-in was cancelled',
  unavailable: "Google Calendar isn't set up on this server yet, so it can't be connected",
};

// The API sends completed sessions newest first, this many at a time. Must
// match COMPLETED_PAGE_SIZE in server/src/modules/sessions/session.controller.js:
// a smaller page would look like the last one.
const COMPLETED_PAGE_SIZE = 20;

const Practice = () => {
  usePageTitle('My practice');
  const toast = useToast();
  const queryClient = useQueryClient();
  const { hash } = useLocation();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState(params.get('calendar') ? 'profile' : 'sessions');
  const profile = useQuery({ queryKey: ['professionals', 'me'], queryFn: () => api.get('/professionals/me') });

  // Google sends the professional back here with ?calendar=... after they
  // answer. On "finish" its code comes after the #, and connecting is done
  // here, signed in, so that only the account that started can finish.
  const { mutate: finishCalendar } = useMutation({
    mutationFn: (answer) => api.post('/google/connect', answer),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['google'] });
      toast('Google Calendar connected');
    },
    onError: (error) => toast(error.message, 'error'),
  });
  const handled = useRef(false);
  const calendar = params.get('calendar');
  useEffect(() => {
    // Once only: Google's code works a single time
    if (!calendar || handled.current) return;
    handled.current = true;
    const answer = new URLSearchParams(hash.slice(1));
    // Takes the code out of the address bar too
    setParams({}, { replace: true });
    if (calendar !== 'finish') {
      if (calendarMessages[calendar]) toast(calendarMessages[calendar], 'error');
    } else if (answer.get('code') && answer.get('state')) {
      finishCalendar({ code: answer.get('code'), state: answer.get('state') });
    } else {
      toast('Google Calendar was not connected, because the Google sign-in did not finish. Please connect again', 'error');
    }
  }, [calendar, hash, setParams, toast, finishCalendar]);

  return <QueryState query={profile}>{(data) => <PracticeFor profile={data} tab={tab} setTab={setTab} />}</QueryState>;
};

function PracticeFor({ profile, tab, setTab }) {
  // An institution's application, or none yet, has its own page
  if (!profile || profile.type === 'institution') return <Navigate to="/apply" replace />;
  if (profile.status !== 'approved') return <Preview profile={profile} tab={tab} setTab={setTab} />;
  return (
    <>
      <PageHeader
        title="My practice"
        description={<RatingSummary average={profile.ratingAverage} count={profile.ratingCount} />}
        action={<Button to={`/therapists/${profile._id}`} variant="outline">See my public profile <ExternalLink className="h-4 w-4" aria-hidden="true" /></Button>}
      />

      {profile.institutionStatus === 'invited' && <Invitation profile={profile} />}

      <div className="mb-8 flex gap-2" role="group" aria-label="Section">
        <Chip selected={tab === 'sessions'} onClick={() => setTab('sessions')}>Sessions</Chip>
        <Chip selected={tab === 'profile'} onClick={() => setTab('profile')}>Profile, hours and calendar</Chip>
      </div>

      {tab === 'sessions' ? <AssignedSessions /> : <EditProfile profile={profile} />}
    </>
  );
}

// Before verification: the same page, with what is left to do on top. The
// profile can be set up, but nothing that involves clients works yet.
function Preview({ profile, tab, setTab }) {
  const { user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (values) => api.post('/professionals/apply', values),
    onSuccess: (updated) => {
      queryClient.setQueryData(['professionals', 'me'], { ...updated, certificate: profile.certificate });
      toast(profile.status === 'rejected' ? 'Changes sent to our team' : 'Details saved');
    },
  });

  return (
    <>
      <PageHeader title="My practice" description="Almost there. Here is what's left before people can book you." />
      <VerificationSteps profile={profile} email={user.email} />

      <div className="mb-8 flex gap-2" role="group" aria-label="Section">
        <Chip selected={tab === 'sessions'} onClick={() => setTab('sessions')}>Sessions</Chip>
        <Chip selected={tab === 'profile'} onClick={() => setTab('profile')}>Profile and hours</Chip>
      </div>

      {tab === 'sessions' ? (
        <EmptyState icon={Inbox} title="Session requests will appear here">
          Once you're verified, people can book the times you set under Profile and hours, and you accept or decline each request here.
        </EmptyState>
      ) : (
        <Card>
          <ProfessionalForm key={profile.updatedAt} profile={profile} mode="apply" type={profile.type} mutation={save} submitLabel="Save details" />
        </Card>
      )}
    </>
  );
}

// An institution has asked this professional to join. Nothing is shared
// until they say yes.
function Invitation({ profile }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const answer = useMutation({
    mutationFn: (accept) => api.post('/professionals/me/institution', { accept }),
    onSuccess: (updated, accept) => {
      queryClient.setQueryData(['professionals', 'me'], { ...updated, certificate: profile.certificate });
      toast(accept ? `You are now part of ${profile.institution.organisationName}` : 'Invitation declined');
    },
    onError: (error) => toast(error.message, 'error'),
  });

  return (
    <Card className="mb-8 border-transparent bg-primary-soft">
      <div className="flex items-start gap-4">
        <Building2 className="mt-1 h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
        <div>
          <p className="text-lg font-bold">{profile.institution?.organisationName} invited you to join them</p>
          <p className="mt-1 text-muted-foreground">
            If you accept, their name appears on your profile and they can see how many sessions you hold, your ratings and their value.
            They never see who your clients are or your notes.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button loading={answer.isPending && answer.variables} disabled={answer.isPending} onClick={() => answer.mutate(true)}>Accept</Button>
            <Button variant="outline" loading={answer.isPending && !answer.variables} disabled={answer.isPending} onClick={() => answer.mutate(false)}>Decline</Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

function AssignedSessions() {
  // Requests lapse, Join buttons appear and sessions end as time passes
  useClock();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  // Intake notes reach verified therapists only, and only when switched on
  const intakeEnabled = useIntakeEnabled();
  const withIntake = useSharedIntake(intakeEnabled && user.role === 'therapist');
  const [notesFor, setNotesFor] = useState(null);
  const [notes, setNotes] = useState('');
  const [cancelling, setCancelling] = useState(null);

  // Open work (requests, confirmed sessions) and the completed history are
  // fetched apart, so the notes on every past session stay reachable
  const query = useQuery({ queryKey: ['sessions', 'assigned'], queryFn: () => api.get('/sessions/assigned') });
  const completed = useInfiniteQuery({
    queryKey: ['sessions', 'assigned', 'completed'],
    queryFn: ({ pageParam }) => api.get('/sessions/assigned', { status: 'completed', ...pageParam }),
    initialPageParam: {},
    getNextPageParam: (page) => page.length < COMPLETED_PAGE_SIZE ? undefined : { before: page.at(-1).scheduledAt, beforeId: page.at(-1)._id },
    select: (data) => data.pages.flat(),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['sessions'] });

  const setStatus = useMutation({
    mutationFn: ({ session, status }) => api.patch(`/sessions/${session._id}/status`, { status }),
    onSuccess: (_, { status }) => {
      refresh();
      setCancelling(null);
      toast({ confirmed: 'Confirmed. We have emailed them the link to join', cancelled: 'Session cancelled', completed: 'Marked as completed' }[status]);
    },
    // The cancel dialog shows its own error; everything else gets a toast
    onError: (error) => { if (!cancelling) toast(error.message, 'error'); },
  });

  // Which button is waiting on the server: the one pressed shows a spinner and
  // the others on the same session are held until it answers.
  const pending = (session, status) =>
    setStatus.isPending && setStatus.variables?.session._id === session._id && (!status || setStatus.variables.status === status);

  const saveNotes = useMutation({
    mutationFn: () => api.put(`/sessions/${notesFor._id}/notes`, { privateNotes: notes }),
    onSuccess: () => {
      refresh();
      setNotesFor(null);
      toast('Notes saved');
    },
  });

  const openNotes = (session) => {
    saveNotes.reset();
    setNotes(session.privateNotes || '');
    setNotesFor(session);
  };

  const notesButton = (session) => (
    <Button variant="ghost" size="sm" onClick={() => openNotes(session)}>
      <NotebookPen className="h-4 w-4" aria-hidden="true" /> {session.privateNotes ? 'Edit notes' : 'Add notes'}
    </Button>
  );

  const renderSession = (session, actions) => (
    <li key={session._id}>
      <SessionCard session={session} name={session.client?.fullName || 'A client who has left'}>
        {session.clientNote && (
          <p className="mt-5 whitespace-pre-line rounded-2xl bg-muted px-5 py-4 wrap-anywhere"><span className="font-semibold">From the client: </span>{session.clientNote}</p>
        )}
        <SessionActions>
          {actions}
          {withIntake.has(session._id) && <IntakeNoteButton session={session} clientName={session.client?.fullName || 'the client'} />}
        </SessionActions>
      </SessionCard>
    </li>
  );

  return (
    <>
      <QueryState query={query}>
        {(sessions) => {
          const requests = sessions.filter((session) => session.status === 'pending' && isUpcoming(session)).reverse();
          const upcoming = sessions.filter((session) => session.status === 'confirmed' && isLive(session)).reverse();
          // Confirmed sessions whose time has passed still need to be closed off
          const toWrapUp = sessions.filter((session) => session.status === 'confirmed' && !isLive(session));
          const past = completed.data || [];

          if (sessions.length === 0 && completed.isSuccess && past.length === 0) {
            return (
              <EmptyState icon={Inbox} title="No bookings yet">
                When someone books one of your open times, it shows here for you to accept. Check that your weekly hours are set under "Profile, hours and calendar".
              </EmptyState>
            );
          }

          return (
            <div className="space-y-12">
              <Section title={`Requests waiting for you (${requests.length})`} icon={Inbox}>
                {requests.length === 0 ? <p className="text-muted-foreground">You're all caught up.</p> : (
                  <ul className="space-y-5">
                    {requests.map((session) => renderSession(session, (
                      <>
                        <Button loading={pending(session, 'confirmed')} disabled={pending(session)} onClick={() => setStatus.mutate({ session, status: 'confirmed' })}>Accept</Button>
                        <Button variant="outline" loading={pending(session, 'cancelled')} disabled={pending(session)} onClick={() => setStatus.mutate({ session, status: 'cancelled' })}>Decline</Button>
                      </>
                    )))}
                  </ul>
                )}
              </Section>

              {toWrapUp.length > 0 && (
                <Section title="Finished? Mark them completed">
                  <ul className="space-y-5">
                    {toWrapUp.map((session) => renderSession(session, (
                      <>
                        <Button loading={pending(session, 'completed')} onClick={() => setStatus.mutate({ session, status: 'completed' })}>Mark completed</Button>
                        {notesButton(session)}
                      </>
                    )))}
                  </ul>
                </Section>
              )}

              <Section title="Upcoming" icon={CalendarDays}>
                {upcoming.length === 0 ? <p className="text-muted-foreground">No confirmed sessions coming up.</p> : (
                  <ul className="space-y-5">
                    {upcoming.map((session) => renderSession(session, (
                      <>
                        <JoinButton session={session} />
                        {notesButton(session)}
                        {isUpcoming(session) && (
                          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => { setStatus.reset(); setCancelling(session); }}>Cancel session</Button>
                        )}
                      </>
                    )))}
                  </ul>
                )}
              </Section>

              {(past.length > 0 || completed.isError) && (
                <Section title="Completed">
                  {/* Sessions that fail to load say so here; whatever has loaded stays */}
                  {completed.isError && !completed.isFetchNextPageError && <FormError error={completed.error} />}
                  {past.length > 0 && <ul className="space-y-5">{past.map((session) => renderSession(session, notesButton(session)))}</ul>}
                  {completed.hasNextPage && (
                    <div className="mt-6 space-y-4 text-center">
                      {completed.isFetchNextPageError && <FormError error={completed.error} />}
                      <Button variant="outline" loading={completed.isFetchingNextPage} onClick={() => completed.fetchNextPage()}>Show older sessions</Button>
                    </div>
                  )}
                </Section>
              )}
            </div>
          );
        }}
      </QueryState>

      <ConfirmModal
        open={!!cancelling}
        onClose={() => setCancelling(null)}
        title="Cancel this confirmed session?"
        confirmLabel="Cancel session"
        loading={setStatus.isPending}
        error={setStatus.error}
        onConfirm={() => setStatus.mutate({ session: cancelling, status: 'cancelled' })}
      >
        {cancelling && (
          <p>
            Your session with <strong>{cancelling.client?.fullName || 'this client'}</strong> on{' '}
            <strong>{formatDateTime(cancelling.scheduledAt)}</strong> will be cancelled. We'll email them to let them know.
          </p>
        )}
      </ConfirmModal>

      <Modal
        open={!!notesFor}
        onClose={() => setNotesFor(null)}
        dirty={!!notesFor && notes !== (notesFor.privateNotes || '')}
        title={`Private notes: ${notesFor?.client?.fullName || 'a client who has left'}`}
        footer={
          <>
            <Button variant="outline" onClick={() => setNotesFor(null)}>Cancel</Button>
            <Button loading={saveNotes.isPending} onClick={() => saveNotes.mutate()}>Save notes</Button>
          </>
        }
      >
        <FormError error={saveNotes.error} />
        <Field label="Session notes" hint="Just for you. The client never sees these, and no one else can open them in the app.">
          {(field) => <Textarea {...field} rows={8} maxLength={5000} value={notes} onChange={(event) => setNotes(event.target.value)} />}
        </Field>
      </Modal>
    </>
  );
}

// Connecting Google Calendar keeps bookings clear of the professional's other
// commitments and gives every confirmed session a Google Meet link.
function GoogleCalendar() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ['google', 'status'], queryFn: () => api.get('/google/status') });

  const connect = useMutation({
    mutationFn: () => api.get('/google/connect'),
    // Hand over to Google's own sign-in page; it sends them back to this page
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (error) => toast(error.message, 'error'),
  });
  const disconnect = useMutation({
    mutationFn: () => api.delete('/google/connect'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['google'] });
      toast('Google Calendar disconnected');
    },
    onError: (error) => toast(error.message, 'error'),
  });

  if (!status.data) return null;
  const { available, connected, email } = status.data;

  return (
    <Card className="mb-8">
      <div className="flex items-start gap-4">
        <CalendarCheck className="mt-1 h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl">Google Calendar and Meet</h2>
          {connected ? (
            <>
              <p className="mt-1 text-muted-foreground">
                Connected{email ? ` as ${email}` : ''}. Times you're busy in your calendar are not offered for booking, and each
                session you accept is added to your calendar with a Google Meet link.
              </p>
              <Button variant="outline" size="sm" className="mt-5" loading={disconnect.isPending} onClick={() => disconnect.mutate()}>Disconnect</Button>
            </>
          ) : available ? (
            <>
              <p className="mt-1 text-muted-foreground">
                Connect your calendar so people can only book when you're really free. Sessions you accept are added to it
                automatically, with a Google Meet link sent to your client.
              </p>
              <Button className="mt-5" loading={connect.isPending} onClick={() => connect.mutate()}>Connect Google Calendar</Button>
            </>
          ) : (
            <p className="mt-1 text-muted-foreground">
              Not available yet. For now, each session you accept gets a private video room, or your own meeting link if you add one below.
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}

function EditProfile({ profile }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (values) => api.patch('/professionals/me', values),
    onSuccess: (updated) => {
      queryClient.setQueryData(['professionals', 'me'], { ...profile, ...updated, institution: profile.institution });
      queryClient.invalidateQueries({ queryKey: ['professional', profile._id] });
      toast('Profile saved');
    },
  });
  const [leaving, setLeaving] = useState(false);
  const leave = useMutation({
    mutationFn: () => api.post('/professionals/me/institution', { accept: false }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['professionals', 'me'], { ...updated, certificate: profile.certificate });
      setLeaving(false);
      toast('You have left the institution');
    },
  });

  return (
    <>
      <GoogleCalendar />
      {profile.certificate && (
        <Card className="mb-8">
          <h2 className="flex items-center gap-2 text-lg"><FileText className="h-5 w-5 text-primary" aria-hidden="true" /> Your certificate</h2>
          <p className="mb-4 mt-1 text-muted-foreground">Checked when you were approved. To change it, contact the Healing Hive team.</p>
          <CertificateFile profile={profile} />
        </Card>
      )}
      {profile.institutionStatus === 'active' && (
        <Card className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <p className="flex items-center gap-3">
            <Building2 className="h-5 w-5 text-primary" aria-hidden="true" />
            You are part of <strong>{profile.institution?.organisationName}</strong>
          </p>
          <Button variant="outline" size="sm" onClick={() => { leave.reset(); setLeaving(true); }}>Leave</Button>
        </Card>
      )}
      <Card>
        <ProfessionalForm profile={profile} mode="edit" mutation={save} submitLabel="Save profile" />
      </Card>

      <ConfirmModal
        open={leaving}
        onClose={() => setLeaving(false)}
        title={`Leave ${profile.institution?.organisationName || 'this institution'}?`}
        cancelLabel="Stay"
        confirmLabel="Leave"
        loading={leave.isPending}
        error={leave.error}
        onConfirm={() => leave.mutate()}
      >
        <p>Their name comes off your profile and they stop seeing your session numbers. Your bookings and clients are not affected.</p>
      </ConfirmModal>
    </>
  );
}

export default Practice;
