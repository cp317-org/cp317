import type { CSSProperties } from 'react'
const paths = {
  video: 'M3 5h18v14H3zM10 9l5 3-5 3z',
  notes: 'M6 3h8l4 4v14H6V3Zm8 0v5h5M9 12h6M9 16h6',
  discussions: 'M20 11a8 8 0 0 1-8 8H5l-3 3V11a9 9 0 0 1 18 0ZM7 10h8M7 14h5',
  communities: 'M16 21v-3a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v3M15 3a4 4 0 0 1 0 8M21 21v-3a4 4 0 0 0-3-3.9M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  search: 'm21 21-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
  plus: 'M12 5v14M5 12h14',
  question: 'M9.5 9a2.5 2.5 0 1 1 4 2c-1.5 1-1.5 1.5-1.5 2.5M12 17h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z',
  arrow: 'M7 17 17 7M7 7h10v10',
  up: 'M12 20V4m-6 6 6-6 6 6',
  close: 'm6 6 12 12M6 18 18 6',
  quiz: 'M9 5h10v16H5V5h4Zm0 0V2h6v5H9V5Zm0 7 2 2 4-4M9 18h6',
  markdown: 'M3 6h18v12H3V6Zm3 9V9l3 3 3-3v6m3-3 2 2 2-2m-2 2V9',
  check: 'm5 12 4 4L19 6',
  lock: 'M5 10h14v11H5V10Zm3 0V6a4 4 0 0 1 8 0v4m-4 4v3',
} as const
export type IconName = keyof typeof paths
export function Icon({ name, className = '', style }: { name: IconName; className?: string; style?: CSSProperties }) {
  return <svg className={`ui-icon ${className}`} style={style} viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
}
