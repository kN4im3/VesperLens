/** The VesperLens mark: the evening star seen through a lens. Takes the colour of its surroundings. */
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" focusable="false" className="vl-logo">
      <circle cx="14" cy="14" r="11" stroke="currentColor" strokeWidth="3" />
      <path d="M22 22l7 7" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
      <path
        d="M14 7.5c.7 4.2 2.3 5.8 6.5 6.5-4.2.7-5.8 2.3-6.5 6.5-.7-4.2-2.3-5.8-6.5-6.5 4.2-.7 5.8-2.3 6.5-6.5z"
        fill="currentColor"
      />
    </svg>
  )
}
