import classNames from 'classnames';

const base =
  'inline-flex items-center justify-center gap-2 whitespace-nowrap max-[22.4375rem]:h-auto max-[22.4375rem]:min-h-10 max-[22.4375rem]:whitespace-normal max-[22.4375rem]:py-2 max-[22.4375rem]:text-center rounded-full font-semibold transition-colors ' +
  'disabled:opacity-60 disabled:cursor-not-allowed select-none';

const variants = {
  primary: 'bg-primary text-primary-foreground hover:bg-primary/90',
  outline: 'border border-border bg-card text-foreground hover:bg-muted',
  soft: 'bg-primary-soft text-primary hover:bg-primary-soft/70',
  ghost: 'text-foreground hover:bg-muted',
  danger: 'bg-danger text-white dark:text-background hover:bg-danger/90',
};

// Generous sizes: nothing here is smaller than a comfortable touch target.
// `icon` is a round button holding only an icon (give it an aria-label). It has
// no side padding of its own: a padding class passed in className cannot
// reliably undo a size's padding, because both stay on the element and the
// stylesheet's order picks the winner.
export const sizes = {
  sm: 'h-10 px-4 text-sm',
  md: 'h-12 px-6 text-base',
  lg: 'h-14 px-8 text-lg',
  icon: 'h-12 w-12 aspect-square shrink-0',
};

export function buttonClasses({ variant = 'primary', size = 'md', className } = {}) {
  return classNames(base, variants[variant], sizes[size], className);
}
