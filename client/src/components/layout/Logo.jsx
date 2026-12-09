import { Link } from 'react-router-dom';
import { StillHere } from '@/components/StillHere';

export function LogoMark({ className = 'h-9 w-9' }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <path d="M16 2.5 27.7 9.25v13.5L16 29.5 4.3 22.75V9.25z" className="fill-honey" />
      <path d="M16 22.2s-5.4-3.3-5.4-7.1a2.9 2.9 0 0 1 5.4-1.5 2.9 2.9 0 0 1 5.4 1.5c0 3.8-5.4 7.1-5.4 7.1z" className="fill-honey-foreground" />
    </svg>
  );
}

// The narrowest phones have room for the mark only. `markOnlyOnSmallPhones` widens that
// to anything under 480 px, so the public header keeps Get help on one row (#185);
// screen readers still hear the name.
export function Logo({ to = '/', markOnlyOnSmallPhones = false }) {
  return (
    <Link to={to} className="flex items-center gap-2 rounded-lg">
      <LogoMark />
      <span className={`whitespace-nowrap leading-none ${markOnlyOnSmallPhones ? 'max-[479px]:sr-only' : 'max-[359px]:sr-only'}`}>
        <span className="block text-lg font-bold tracking-tight">Healing Hive</span>
        <span className="block text-xs italic text-muted-foreground"><StillHere /></span>
        <span className="sr-only">, home</span>
      </span>
    </Link>
  );
}
