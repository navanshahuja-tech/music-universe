/**
 * One-colour music-note mark for Apple Music links (lucide-react has no brand icons, and
 * Apple's own logo is trademark-restricted).
 */
export function AppleMusicIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M5.5 1h13A4.5 4.5 0 0 1 23 5.5v13a4.5 4.5 0 0 1-4.5 4.5h-13A4.5 4.5 0 0 1 1 18.5v-13A4.5 4.5 0 0 1 5.5 1Zm11.2 3.6-7 1.5a.9.9 0 0 0-.7.9v8.1a2.6 2.6 0 0 0-1.2-.3c-1.3 0-2.4.9-2.4 2s1.1 2 2.4 2 2.4-.9 2.4-2V9.6l5.6-1.2v5.1a2.6 2.6 0 0 0-1.2-.3c-1.3 0-2.4.9-2.4 2s1.1 2 2.4 2 2.4-.9 2.4-2V5.5a.9.9 0 0 0-1.3-.9Z"
      />
    </svg>
  )
}
