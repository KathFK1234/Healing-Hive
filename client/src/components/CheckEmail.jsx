import { MailCheck } from 'lucide-react';

// After signing up when the email address has to be confirmed first. The same
// words whether or not the address already had an account, as the server's.
export function CheckEmail({ email, message, onAgain }) {
  return (
    <div role="status" className="space-y-4 text-center">
      <MailCheck className="mx-auto h-12 w-12 text-primary" aria-hidden="true" />
      <h2 className="text-xl">Check your email</h2>
      <p className="text-muted-foreground">{message}</p>
      <p className="font-semibold wrap-anywhere">{email}</p>
      <p className="text-sm text-muted-foreground">
        Nothing there after a few minutes? Look in your spam folder, or{' '}
        <button type="button" onClick={onAgain} className="font-semibold text-primary hover:underline">sign up again</button>.
      </p>
    </div>
  );
}
