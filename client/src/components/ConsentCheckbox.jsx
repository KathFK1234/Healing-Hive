import { useId } from 'react';
import { Link } from 'react-router-dom';

// The yes to the privacy notice that signing up needs. Its own control rather
// than a Field: the label sits beside the box, and holds a link.
export function ConsentCheckbox({ checked, onChange, error }) {
  const id = useId();
  return (
    <div className="space-y-2">
      <div className="flex items-start gap-3">
        <input
          id={id}
          type="checkbox"
          required
          className="mt-1 h-5 w-5 shrink-0 accent-[hsl(var(--primary))]"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <label htmlFor={id} className="text-sm">
          I have read the{' '}
          <Link to="/privacy" target="_blank" rel="noopener" className="font-semibold text-primary hover:underline">privacy notice<span className="sr-only"> (opens in a new tab)</span></Link>{' '}
          and agree that Healing Hive keeps what I share, including health information such as moods and journal entries, to support me.
        </label>
      </div>
      {error && <p id={`${id}-error`} className="text-sm font-semibold text-danger">{error}</p>}
    </div>
  );
}
