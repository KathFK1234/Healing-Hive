// Keyboard behaviour for a group of buttons that act as radio buttons
// (role="radiogroup" around role="radio"): screen readers announce them as
// such, so the arrow keys have to work as they do on the browser's own.

// Where a key moves to in a group of `count`, from `index`; null for other keys
export function radioTarget(key, index, count) {
  if (key === 'ArrowRight' || key === 'ArrowDown') return (index + 1) % count;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

// onKeyDown for the group: moves to that choice and picks it
export function onRadioKeyDown(event) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const radios = [...event.currentTarget.querySelectorAll('[role="radio"]')];
  const target = radioTarget(event.key, radios.indexOf(event.target), radios.length);
  if (target === null) return;
  event.preventDefault();
  radios[target].focus();
  radios[target].click();
}

// tabIndex for one choice: Tab stops once, at the picked one or else the first
export const radioTabIndex = (picked, isPicked, isFirst) => ((picked ? isPicked : isFirst) ? 0 : -1);
