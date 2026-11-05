import { Button } from './Button'
import { Icon } from './Icon'

export type Section = 'workspace' | 'discussions' | 'communities'

export function Navigation({ section, onNavigate }: { section: Section; onNavigate: (section: Section) => void }) {
  return <nav className="workspace-nav" aria-label="Main navigation">
    {(['workspace', 'discussions', 'communities'] as const).map(item => (
      <Button key={item} className="button quiet" aria-pressed={section === item} onClick={() => onNavigate(item)}>
        <Icon name={item === 'workspace' ? 'notes' : item} />
        {item === 'workspace' ? 'Study workspace' : item === 'discussions' ? 'Discussions' : 'Communities'}
      </Button>
    ))}
  </nav>
}
