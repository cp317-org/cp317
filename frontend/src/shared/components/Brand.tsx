/** Keep the product mark shared between the workspace and the session screen. */
export function Brand() {
  return <a className="brand" href="#main" aria-label="Studyspace workspace">
    <svg className="brand-mark" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M5 7c4-2 7-2 11 0 4-2 7-2 11 0v20c-4-2-7-2-11 0-4-2-7-2-11 0V7Z" stroke="currentColor" strokeWidth="1.8" />
      <path d="M16 7v20M9 12l3 1M9 17l3 1M20 13l3-1M20 18l3-1" stroke="currentColor" strokeWidth="1.8" />
    </svg>
    <span className="brand-copy"><strong>Studyspace</strong><span>A little space to learn</span></span>
  </a>
}
