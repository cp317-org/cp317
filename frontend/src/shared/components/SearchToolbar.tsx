import type { ReactNode } from 'react'

type Props = {
  section: string
  placeholder: string
  search: string
  onSearch: (search: string) => void
  children?: ReactNode
}

export function SearchToolbar({ section, placeholder, search, onSearch, children }: Props) {
  return <div className="community-toolbar">
    <label className="community-search">
      <span className="sr-only">Search {section}</span>
      <input type="search" placeholder={placeholder} value={search} onChange={event => onSearch(event.target.value)} />
    </label>
    {children}
  </div>
}
