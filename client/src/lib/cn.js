import classNames from 'classnames';
import { twMerge } from 'tailwind-merge';

// Joins classes like classnames, then lets a later Tailwind class replace an
// earlier one it conflicts with. UI components put their own classes first and
// the caller's className last, so `<Card className="p-0">` really has no
// padding: with plain joining both p-6 and p-0 stay on the element, and the
// stylesheet's order, not the caller, decides which one applies.
export function cn(...args) {
  return twMerge(classNames(...args));
}
