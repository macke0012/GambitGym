/** Step-through icons on one 16px grid, filled so they read at button size. Decorative: the button names the action. */
export default function StepIcon({ kind }: { kind: 'first' | 'prev' | 'next' | 'last' }) {
  const d = {
    first: 'M3 3h2v10H3zM13 3v10L6 8z',
    prev: 'M11 3v10L4 8z',
    next: 'M5 3v10l7-5z',
    last: 'M11 3h2v10h-2zM3 3v10l7-5z',
  }[kind];
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path d={d} fill="currentColor" />
    </svg>
  );
}
