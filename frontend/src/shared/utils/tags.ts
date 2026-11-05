export const tagsFrom = (value: string) => [...new Set(value.split(',').map(tag => tag.trim().replace(/^#/, '')).filter(Boolean))].slice(0, 10)
