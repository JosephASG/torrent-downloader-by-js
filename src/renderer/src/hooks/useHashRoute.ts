import { useSyncExternalStore } from 'react'

export type Route = 'downloads' | 'settings'

const ROUTES: readonly Route[] = ['downloads', 'settings']
const DEFAULT_ROUTE: Route = 'downloads'

// Hash routing works with both the dev server URL and the packaged file:// load, and changing
// the hash never reloads the page, so renderer state and listeners survive navigation.
function readRoute(): Route {
  const value = window.location.hash.replace(/^#\/?/, '')
  return ROUTES.includes(value as Route) ? (value as Route) : DEFAULT_ROUTE
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

export function routeHref(route: Route): string {
  return `#/${route}`
}

export function useHashRoute(): Route {
  return useSyncExternalStore(subscribe, readRoute, () => DEFAULT_ROUTE)
}
