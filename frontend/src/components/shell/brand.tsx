export function BrandMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden>
      <rect x="0.75" y="0.75" width="18.5" height="18.5" rx="5" stroke="#B5E27A" strokeWidth="1.5" />
      <path d="M6 13.5 9 6.5l3 7M7.2 11h3.6M14 6.5v7" stroke="#EDEEF0" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Brand({ compact }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 text-base font-medium text-fg">
      <BrandMark />
      <span className={compact ? "sr-only" : undefined}>Assessment</span>
    </span>
  );
}
