import { Button } from './Button'
import { Icon } from './Icon'

export type Section = 'workspace' | 'discussions' | 'communities' | 'keys'

export function Navigation({ section, onNavigate, showKeys = false }: { section: Section; onNavigate: (section: Section) => void; showKeys?: boolean }) {
  const items: Section[] = ['workspace', 'discussions', 'communities', ...(showKeys ? ['keys' as const] : [])]
  return <nav className="workspace-nav" aria-label="Main navigation">
    {items.map(item => (
      <Button key={item} className="button quiet" aria-pressed={section === item} onClick={() => onNavigate(item)}>
        <Icon name={item === 'workspace' ? 'notes' : item === 'keys' ? 'lock' : item} />
        {item === 'workspace' ? 'Study workspace' : item === 'discussions' ? 'Discussions' : item === 'keys' ? 'API keys' : 'Communities'}
      </Button>
    ))}
  </nav>
}
