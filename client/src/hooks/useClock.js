import { useEffect, useState } from 'react';

const EVERY_MS = 15 * 1000;

// Draws the component again as time passes, for anything that depends on what
// time it is: a Join button that appears 15 minutes before a session, a session
// that ends. Asks the server for nothing. Browsers slow timers down in a tab
// nobody is looking at, so it also catches up the moment the tab is shown.
export function useClock() {
  const [, setNow] = useState(0);
  useEffect(() => {
    const tick = () => { if (!document.hidden) setNow(Date.now()); };
    const timer = setInterval(tick, EVERY_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
}
