/** Keep the product mark shared between the workspace and the session screen. */
export function Brand() {
  return <a className="brand" href="#main" aria-label="Studyspace workspace">
    <svg className="brand-mark" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M4 5h10l3 4h11v19H4V5Z" stroke="currentColor" strokeWidth="1.8" />
      <path d="M9 14h14M9 19h14M9 24h8" stroke="currentColor" strokeWidth="1.8" />
    </svg>
    <span className="brand-copy"><strong>Studyspace</strong><span>Notes & practice</span></span>
  </a>
}
