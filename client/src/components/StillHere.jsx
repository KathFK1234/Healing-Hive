// The tagline is written "St;ll Here" after the semicolon movement: a story
// that could have ended, but goes on. Screen readers would read "St;ll" as
// letters or as "street", so they are given the word itself.
export function StillHere({ children = ' Here' }) {
  return (
    <>
      <span aria-hidden="true">St;ll</span>
      <span className="sr-only">Still</span>
      {children}
    </>
  );
}
