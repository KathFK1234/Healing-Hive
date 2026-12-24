import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Eye, FileText, KeyRound, Phone, Share2, Trash2, Undo2 } from 'lucide-react';
import { api, API_ORIGIN } from '@/lib/api';
import { CRISIS_CONTACTS, telHref } from '@/lib/crisis';
import { INTAKE_FIELDS } from '@/lib/intake';
import { formatDate, formatDateTime } from '@/lib/format';
import { Badge, Button, Card, ConfirmModal, Field, FormError, Input, Modal, Select, Textarea, useToast } from '@/components/ui';

// Intake notes: a person's own AI assistant drafts what they want a therapist
// to know before a first session; the person checks it here and shares it with
// one therapist for one booking. The server switches the feature on and off
// (INTAKE_NOTES_ENABLED, read from GET /features); while it is off none of
// this shows and its routes answer 404.


export function useIntakeEnabled() {
  const features = useQuery({ queryKey: ['features'], queryFn: () => api.get('/features'), staleTime: Infinity });
  return features.data?.intakeNotes === true;
}

// The words as written, as plain text: never HTML, markdown or links, since
// they came from an AI assistant and could carry anything
export function NoteFields({ fields }) {
  return (
    <dl className="space-y-3">
      {INTAKE_FIELDS.filter(({ key }) => fields[key]).map(({ key, label }) => (
        <div key={key}>
          <dt className="text-sm font-semibold">{label}</dt>
          <dd className="whitespace-pre-wrap break-words text-muted-foreground">{fields[key]}</dd>
        </div>
      ))}
    </dl>
  );
}

// `announce` only where it appears because of what the person just did (the
// Share dialog). On the card it is part of the page and is read in order.
function SafetyMessage({ safety, announce = false }) {
  return (
    <section role={announce ? 'alert' : undefined} aria-label={announce ? undefined : 'Help if you need it now'} className="rounded-2xl bg-danger-soft p-4">
      <p>{safety.reply}</p>
      <ul className="mt-3 space-y-2">
        {CRISIS_CONTACTS.map((contact) => (
          <li key={contact.phone} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span><span className="font-semibold">{contact.name}</span> <span className="text-sm text-muted-foreground">· {contact.hours}</span></span>
            <a href={telHref(contact.phone)} className="inline-flex items-center gap-1.5 font-bold text-danger">
              <Phone className="h-4 w-4" aria-hidden="true" /> Call {contact.phone}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function NoteCard({ note, onEdit, onShare, onDelete }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  // Which note a button acts on, for screen readers, after the visible words:
  // how the note begins, which tells two notes of the same day apart
  const start = note.fields && INTAKE_FIELDS.map(({ key }) => note.fields[key]).find(Boolean);
  const which = start
    ? `note starting "${start.length > 40 ? `${start.slice(0, 40).trimEnd()}…` : start}"`
    : `note from ${formatDateTime(note.createdAt)}`;
  const takeBack = useMutation({
    mutationFn: () => api.post(`/intake/notes/${note._id}/unshare`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['intake', 'notes'] }); toast('Taken back. The therapist can no longer open it'); },
    onError: (error) => toast(error.message, 'error'),
  });
  return (
    <li className="rounded-2xl border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">From {note.from || 'your assistant'} · {formatDate(note.createdAt)}</p>
        {note.share
          ? <Badge tone={note.share.ended ? 'neutral' : 'primary'}>{note.share.ended ? 'Booking cancelled' : `Shared with ${note.share.therapist}`}</Badge>
          : <Badge>Draft: only you can see it</Badge>}
      </div>
      {note.unreadable
        ? <p className="mt-3 text-sm">This note can no longer be opened, so it can't be read or shared. Please delete it.</p>
        : <div className="mt-3"><NoteFields fields={note.fields} /></div>}
      {note.safety && <div className="mt-4"><SafetyMessage safety={note.safety} /></div>}
      {note.share?.ended && (
        <p className="mt-3 text-sm">That booking was cancelled, so the therapist can no longer open this note. Take it back to share it for another session.</p>
      )}
      {note.share?.session && !note.share.ended && (
        <p className="mt-3 text-sm text-muted-foreground">For your session on {formatDateTime(note.share.session.scheduledAt)}. It is deleted 24 hours after the session ends.</p>
      )}
      {!note.share && <p className="mt-3 text-sm text-muted-foreground">Deleted on {formatDate(note.expiresAt)} unless you change or share it.</p>}
      {note.views.length > 0 && (
        <div className="mt-3 text-sm">
          <p className="font-semibold">Who opened it</p>
          <ul className="text-muted-foreground">
            {note.views.map((view) => <li key={view.at}><Eye className="mr-1 inline h-4 w-4" aria-hidden="true" />{view.by}, {formatDateTime(view.at)}</li>)}
          </ul>
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {note.share ? (
          <Button variant="outline" size="sm" aria-label={`Take it back: ${which}`} loading={takeBack.isPending} onClick={() => takeBack.mutate()}>
            <Undo2 className="h-4 w-4" aria-hidden="true" /> Take it back
          </Button>
        ) : !note.unreadable && (
          <>
            <Button size="sm" aria-label={`Share with my therapist: ${which}`} onClick={() => onShare(note)}><Share2 className="h-4 w-4" aria-hidden="true" /> Share with my therapist</Button>
            <Button variant="outline" size="sm" aria-label={`Edit ${which}`} onClick={() => onEdit(note)}>Edit</Button>
          </>
        )}
        <Button variant="ghost" size="sm" aria-label={`Delete ${which}`} onClick={() => onDelete(note)}><Trash2 className="h-4 w-4" aria-hidden="true" /> Delete</Button>
      </div>
    </li>
  );
}

function EditModal({ note, onClose }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [fields, setFields] = useState(() => Object.fromEntries(INTAKE_FIELDS.map(({ key }) => [key, note?.fields[key] || ''])));
  const save = useMutation({
    mutationFn: () => api.patch(`/intake/notes/${note._id}`, Object.fromEntries(Object.entries(fields).filter(([, value]) => value.trim()))),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['intake', 'notes'] }); toast('Note saved'); onClose(); },
  });
  const dirty = INTAKE_FIELDS.some(({ key }) => fields[key] !== (note.fields[key] || ''));
  return (
    <Modal open onClose={onClose} dirty={dirty} title="Edit your intake note" footer={(
      <>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="intake-edit" loading={save.isPending}>Save note</Button>
      </>
    )}>
      <form id="intake-edit" className="space-y-4" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
        <FormError error={save.error} />
        {INTAKE_FIELDS.map(({ key, label, max, rows }) => (
          <Field key={key} label={label}>
            {(field) => rows
              ? <Textarea {...field} rows={rows} maxLength={max} value={fields[key]} onChange={(event) => setFields({ ...fields, [key]: event.target.value })} />
              : <Input {...field} maxLength={max} value={fields[key]} onChange={(event) => setFields({ ...fields, [key]: event.target.value })} />}
          </Field>
        ))}
      </form>
    </Modal>
  );
}

function ShareModal({ note, onClose }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const bookings = useQuery({ queryKey: ['intake', 'bookings'], queryFn: () => api.get('/intake/bookings') });
  const [sessionId, setSessionId] = useState('');
  const [safety, setSafety] = useState(null);
  const share = useMutation({
    mutationFn: (body) => api.post(`/intake/notes/${note._id}/share`, body),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['intake', 'notes'] }); toast('Shared. You can take it back at any time'); onClose(); },
    onError: (error) => { if (error.code === 'SAFETY_CHECK') setSafety(note.safety || { reply: error.message }); },
  });
  // The first booking is chosen until the person picks another
  const chosen = sessionId || bookings.data?.[0]?._id || '';
  return (
    <Modal open onClose={onClose} title="Share with one therapist" footer={(
      <>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        {safety
          ? <Button loading={share.isPending} onClick={() => share.mutate({ sessionId: chosen, confirmSafety: true })}>Share anyway</Button>
          : <Button loading={share.isPending} disabled={!chosen} onClick={() => share.mutate({ sessionId: chosen })}>Share</Button>}
      </>
    )}>
      <div className="space-y-4">
        {safety ? <SafetyMessage safety={safety} announce /> : (
          <>
            <p className="text-muted-foreground">Only the therapist for the session you choose can open it, and you will see each time they do. You can take it back at any time.</p>
            {share.error?.code !== 'SAFETY_CHECK' && <FormError error={share.error || bookings.error} />}
            {bookings.data?.length === 0 ? (
              <p>You have no upcoming session with a verified therapist yet. Book one first, then share your note with them.</p>
            ) : (
              <Field label="Session">
                {(field) => (
                  <Select {...field} value={chosen} onChange={(event) => setSessionId(event.target.value)}>
                    {(bookings.data || []).map((booking) => <option key={booking._id} value={booking._id}>{booking.therapist}, {formatDateTime(booking.scheduledAt)}</option>)}
                  </Select>
                )}
              </Field>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

function Keys() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const keys = useQuery({ queryKey: ['intake', 'tokens'], queryFn: () => api.get('/intake/tokens') });
  const [form, setForm] = useState({ name: '', days: 30 });
  const [made, setMade] = useState(null);
  const make = useMutation({
    mutationFn: () => api.post('/intake/tokens', form),
    onSuccess: (key) => { queryClient.invalidateQueries({ queryKey: ['intake', 'tokens'] }); setForm({ name: '', days: 30 }); setMade(key); },
  });
  const remove = useMutation({
    mutationFn: (key) => api.delete(`/intake/tokens/${key._id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['intake', 'tokens'] }); toast('Key removed. It no longer works'); },
    onError: (error) => toast(error.message, 'error'),
  });
  // Said in the dialog, not as a toast: those sit behind an open dialog
  const [copied, setCopied] = useState('');
  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); setCopied('Copied'); } catch { setCopied('Copy it by hand: select the text and copy'); }
  };
  const closeMade = () => { setMade(null); setCopied(''); };
  return (
    <div className="mt-6">
      <h3 className="font-semibold">Keys for your assistant</h3>
      <p className="mt-1 text-sm text-muted-foreground">A key lets an assistant write drafts here and nothing else: it can't read anything from Healing Hive.</p>
      {keys.isError && <div className="mt-3"><FormError error={keys.error} /></div>}
      {(keys.data || []).length > 0 && (
        <ul className="mt-3 space-y-2">
          {keys.data.map((key) => (
            <li key={key._id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-muted px-4 py-2 text-sm">
              <span><KeyRound className="mr-1 inline h-4 w-4" aria-hidden="true" /><span className="font-semibold">{key.name}</span> · works until {formatDate(key.expiresAt)}{key.lastUsedAt && `, last used ${formatDate(key.lastUsedAt)}`}</span>
              <Button variant="ghost" size="sm" aria-label={`Remove key ${key.name}`} loading={remove.isPending && remove.variables?._id === key._id} onClick={() => remove.mutate(key)}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); make.mutate(); }}>
        <Field label="Key name" className="min-w-40 flex-1">
          {(field) => <Input {...field} required maxLength={40} placeholder="For example: my phone's assistant" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />}
        </Field>
        <Field label="Works for">
          {(field) => (
            <Select {...field} value={form.days} onChange={(event) => setForm({ ...form, days: Number(event.target.value) })}>
              <option value={7}>7 days</option>
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
            </Select>
          )}
        </Field>
        <Button type="submit" variant="outline" loading={make.isPending} disabled={!form.name.trim()}>Make a key</Button>
      </form>
      <FormError error={make.error} />
      <Modal open={!!made} onClose={closeMade} title="Your new key" footer={<Button onClick={closeMade}>Done</Button>}>
        {made && (
          <div className="space-y-4">
            <p>Give these two to your assistant. The key is shown only now: if you lose it, remove it and make another.</p>
            <Field label="Server address (MCP, Streamable HTTP)">
              {(field) => <Input {...field} readOnly value={`${API_ORIGIN || window.location.origin}/mcp`} onFocus={(event) => event.target.select()} />}
            </Field>
            <Field label="Key (send it as a Bearer token)">
              {(field) => <Input {...field} readOnly value={made.token} onFocus={(event) => event.target.select()} />}
            </Field>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" size="sm" onClick={() => copy(made.token)}><Copy className="h-4 w-4" aria-hidden="true" /> Copy the key</Button>
              <p role="status" className="text-sm font-semibold">{copied}</p>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

// Settings, for people looking for support
export function IntakeNotesCard() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const notes = useQuery({ queryKey: ['intake', 'notes'], queryFn: () => api.get('/intake/notes') });
  const [editing, setEditing] = useState(null);
  const [sharing, setSharing] = useState(null);
  // These two dialogs exist only while open, so the browser can't put focus
  // back on the button that opened them: do it here
  const opener = useRef(null);
  const openWith = (set) => (note) => { opener.current = document.activeElement; set(note); };
  const closeWith = (set) => () => { set(null); requestAnimationFrame(() => opener.current?.isConnected && opener.current.focus()); };
  const [deleting, setDeleting] = useState(null);
  const remove = useMutation({
    mutationFn: () => api.delete(`/intake/notes/${deleting._id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['intake', 'notes'] }); setDeleting(null); toast('Note deleted'); },
  });
  return (
    <Card>
      <h2 className="text-lg">Intake notes from your AI assistant</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        If you use an AI assistant, it can draft a note of what you'd like a therapist to know before your first session.
        Only you see a draft. Check it, change it or delete it; nothing reaches a therapist unless you share it with them for one session.
      </p>
      <FormError error={notes.error} />
      {notes.data?.length > 0 && (
        <ul className="mt-4 space-y-4">
          {notes.data.map((note) => <NoteCard key={note._id} note={note} onEdit={openWith(setEditing)} onShare={openWith(setSharing)} onDelete={(target) => { remove.reset(); setDeleting(target); }} />)}
        </ul>
      )}
      {notes.data?.length === 0 && <p className="mt-4 text-sm"><FileText className="mr-1 inline h-4 w-4" aria-hidden="true" />No notes yet.</p>}
      <Keys />
      {editing && <EditModal note={editing} onClose={closeWith(setEditing)} />}
      {sharing && <ShareModal note={sharing} onClose={closeWith(setSharing)} />}
      <ConfirmModal open={!!deleting} onClose={() => setDeleting(null)} title="Delete this note?" confirmLabel="Delete note" loading={remove.isPending} error={remove.error} onConfirm={() => remove.mutate()}>
        <p>It is deleted straight away{deleting?.share ? ', and the therapist can no longer open it' : ''}.</p>
      </ConfirmModal>
    </Card>
  );
}

// Practice page, for therapists: only notes shared with them, opened on purpose
export function useSharedIntake(enabled) {
  const shared = useQuery({ queryKey: ['intake', 'shared'], queryFn: () => api.get('/intake/shared'), enabled });
  return new Set((shared.data || []).map((item) => item.session));
}

export function IntakeNoteButton({ session, clientName }) {
  const [open, setOpen] = useState(false);
  const note = useQuery({ queryKey: ['intake', 'session', session._id], queryFn: () => api.get(`/intake/sessions/${session._id}`), enabled: open, staleTime: 0, gcTime: 0 });
  return (
    <>
      <Button variant="ghost" size="sm" aria-label={`Intake note from ${clientName}, ${formatDateTime(session.scheduledAt)}`} onClick={() => setOpen(true)}><FileText className="h-4 w-4" aria-hidden="true" /> Intake note</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Intake note from ${clientName}`} footer={<Button onClick={() => setOpen(false)}>Close</Button>}>
        <FormError error={note.error} />
        {note.data && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Drafted with {clientName}'s own AI assistant and checked by them. It is in their words and is not a clinical assessment.
              They can see that you opened it, and can take it back.
            </p>
            <NoteFields fields={note.data.fields} />
          </div>
        )}
      </Modal>
    </>
  );
}
