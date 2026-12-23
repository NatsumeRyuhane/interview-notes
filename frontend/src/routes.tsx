import type { ReactNode } from 'react'

export const roster = '/candidates/'
export const jobsPath = '/jobs/'
export const newCandidate = roster + 'new/'
export function recordPath(id: string, round?: string) {
  return round ? '/interview?candidate=' + id + '&sessid=' + round : roster + id + '/'
}
export const jobPath = (id: string) => jobsPath + '?id=' + id

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
export function route(path: string) {
  const { pathname, searchParams } = new URL(path, location.origin)
  const url = pathname.replace(/\/$/, '')
  if (url === '/candidates') return { page: 'home' } as const
  if (url === '/jobs') return { page: 'jobs', job: searchParams.get('id') } as const
  if (url === '/candidates/new') return { page: 'new' } as const
  const round = url === '/interview' ? searchParams.get('sessid') : undefined
  const id =
    url === '/interview' ? searchParams.get('candidate') : url.match(/^\/candidates\/([^/]+)$/)?.[1]
  if (id && uuid.test(id) && (round === undefined || (round && uuid.test(round))))
    return { page: 'record', id, round } as const
}

// Intercept only ordinary same-tab navigation. Native links keep browser menus,
// middle clicks, modifier clicks, and copy-link actions working.
export function Link({
  href,
  go,
  children,
  className = '',
  current,
  label,
  disabled,
}: {
  href: string
  go: () => void
  children: ReactNode
  className?: string
  label?: string
  current?: boolean
  disabled?: boolean
}) {
  return (
    <a
      className={'nav-control ' + className}
      href={href}
      aria-label={label}
      title={label}
      aria-current={current ? 'page' : undefined}
      aria-disabled={disabled || undefined}
      onClick={(event) => {
        if (disabled || event.currentTarget.closest('fieldset:disabled')) {
          event.preventDefault()
          return
        }
        if (event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
        event.preventDefault()
        go()
      }}
    >
      {children}
    </a>
  )
}
