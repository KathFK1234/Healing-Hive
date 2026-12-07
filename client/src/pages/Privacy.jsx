import { Link } from 'react-router-dom';
import { Card, PageHeader } from '@/components/ui';
import { usePageTitle } from '@/hooks/usePageTitle';

// The privacy notice people agree to at sign-up. When its content changes in a
// way people must agree to again, change PRIVACY_VERSION in
// server/src/modules/users/user.model.js and the date below together.
// No data loading: like Help, it must open even if the server is down.
export const PRIVACY_DATE = '7 December 2026';

const Section = ({ title, children }) => (
  <Card as="section">
    <h2 className="text-lg">{title}</h2>
    <div className="mt-3 space-y-3 text-muted-foreground">{children}</div>
  </Card>
);

const List = ({ items }) => (
  <ul className="list-disc space-y-2 pl-5">
    {items.map((item) => <li key={item}>{item}</li>)}
  </ul>
);

const Privacy = () => {
  usePageTitle('Privacy notice');
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title="Privacy notice"
        description={`What Healing Hive keeps about you, why, who else receives it, and how to download or delete it. Last changed ${PRIVACY_DATE}.`}
      />

      <Section title="What we keep">
        <List items={[
          'Your account: your name, email address, phone number if you give one, preferred language, and your password, stored only as a scrambled hash nobody can read back.',
          'What you add: mood check-ins, journal entries, reminders, saved nuggets, your messages to the AI companion and its replies, session requests and the note you send with them, ratings and comments, and the events you register for.',
          'If you offer support as a professional: your application, licence number, certificate, profile, rates and working hours, your private session notes, and, if you connect it, which Google account your calendar uses.',
        ]} />
        <p>Moods, journal entries, companion chats and session details are health information. We only keep them because you agree to it when you sign up, and you can take that back at any time by deleting your account.</p>
      </Section>

      <Section title="Why we keep it">
        <List items={[
          'To give you the service: your journal and moods back to you, sessions with the professional you choose, reminders, and the AI companion.',
          'To email you about your account and sessions: password resets, booking confirmations and cancellations.',
          'To keep you safe: messages to the companion are checked automatically for words that suggest danger, so help contacts can be shown straight away.',
        ]} />
        <p>We do not sell your information, show you adverts, or use it for anything else.</p>
      </Section>

      <Section title="Who can see it">
        <List items={[
          'You.',
          'A professional you book sees your name, the time and type of session, and the note you send (and your email address, if they use Google Calendar). Their private notes about a session are theirs and are never shown to you.',
          'An institution sees how many sessions its professionals hold, never who their clients are.',
          'Healing Hive administrators see names, email addresses and professionals’ applications. They have no way into your journal, moods or companion chats.',
        ]} />
      </Section>

      <Section title="Where it is stored, and who else receives it">
        <p>Everything is stored with Railway, on servers in the Netherlands, outside Kenya. These services also receive some of it, only when the feature that needs them is used:</p>
        <List items={[
          'Anthropic (USA), which runs the AI companion: your companion chat, each time you send a message.',
          'Brevo (France), which sends our emails: your name, email address and what the email says.',
          'Google (USA), only if your professional connects their Google Calendar: your email address and the session time go into their calendar.',
          'Jitsi Meet, when a session uses a Jitsi meeting room: the call itself.',
        ]} />
        <p>The web app is served by GitHub Pages, which keeps nothing you type. Your browser keeps your sign-in and your light or dark choice on this device, and no cookies are used.</p>
      </Section>

      <Section title="How long we keep it">
        <p>Until you delete it, or delete your account. Deleting your account removes your information at once. Copies of the database kept for recovering from a failure can still hold it for up to 30 days, after which they are deleted too.</p>
        <p>When you delete your account, sessions you had already finished stay in the other person&rsquo;s history without your name, because they took part in them too. Upcoming sessions are cancelled and the other person is told. Nuggets you wrote stay published without your name.</p>
      </Section>

      <Section title="Your rights">
        <List items={[
          'See and download everything we keep about you: Settings, then Download my data.',
          'Correct your details: Settings.',
          'Delete your account and everything in it: Settings, then Delete my account.',
          'Complain to Kenya’s Office of the Data Protection Commissioner (odpc.go.ke) if you think we have handled your information wrongly.',
        ]} />
        <p>
          <Link to="/settings" className="font-semibold text-primary hover:underline">Go to Settings</Link>
        </p>
      </Section>
    </div>
  );
};

export default Privacy;
