export function Avatar({ name }: { name: string }) { return <span className="student-avatar" aria-label={`${name} avatar`}>{name.split(' ').map(word => word[0]).slice(0, 2).join('')}</span> }
