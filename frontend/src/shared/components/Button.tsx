import type { ComponentPropsWithoutRef } from 'react'

/** Shared styling entry point; preserve native button and form-submit behavior. */
export function Button({ className = 'button secondary', ...props }: ComponentPropsWithoutRef<'button'>) {
  return <button className={className} {...props} />
}
