export function Tags({ tags }: { tags: string[] }) { return <div className="community-tags">{tags.map(tag => <span key={tag}>#{tag}</span>)}</div> }
