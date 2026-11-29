// The app's mark (same geometry as assets/icon.svg) and the wordmark for the title bar.
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg className="rn-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect x="2" y="2" width="60" height="60" rx="14" fill="var(--vwsq-iris-500)" />
      <path d="M15 16.5 L34 32 L15 47.5 Z" fill="var(--vwsq-warm-raised)" stroke="var(--vwsq-warm-raised)" strokeWidth="3" strokeLinejoin="round" />
      <rect x="39" y="21" width="13" height="7" rx="3.5" fill="var(--vwsq-warm-raised)" />
      <rect x="39" y="36" width="13" height="7" rx="3.5" fill="var(--vwsq-warm-raised)" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="rn-wordmark" aria-label="Runnables">
      <Mark />
      <span className="rn-wordmark__text">runnables</span>
    </span>
  );
}
