export const dateLabel = (date: string) => new Date(date).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export const noteDate = (date: string) => new Date(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

