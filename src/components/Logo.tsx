export function Logo({ size = 40 }: { size?: number }) {
  return (
    <div className="brand-mark" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 48 48" width={size} height={size}>
        <path
          d="M24 6.5c1.35 7.7 4.4 11.6 11.7 14.5 2 .8 4.1 1.8 5.8 3-1.7 1.2-3.8 2.2-5.8 3C28.4 29.9 25.35 33.8 24 41.5c-1.35-7.7-4.4-11.6-11.7-14.5-2-.8-4.1-1.8-5.8-3 1.7-1.2 3.8-2.2 5.8-3C19.6 18.1 22.65 14.2 24 6.5Z"
          fill="rgba(255,255,255,.96)"
        />
        <circle cx="29.2" cy="19.2" r="4.1" fill="var(--mark-cut, #0d2838)" opacity=".9" />
        <circle cx="13.8" cy="34.6" r="1.5" fill="rgba(255,255,255,.75)" />
      </svg>
    </div>
  );
}
