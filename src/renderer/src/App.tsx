import { useCallback, useEffect, useState } from 'react'
import {
  type AppSettings,
  type TorrentErrorPayload,
  type TorrentSnapshot,
  HISTORY_STATUSES
} from '../../shared/torrent'
import { SettingsPanel } from './components/SettingsPanel'
import { TorrentDetails } from './components/TorrentDetails'
import { TorrentList } from './components/TorrentList'
import { type Route, routeHref, useHashRoute } from './hooks/useHashRoute'
import { formatBytes, formatSpeed } from './utils/format'

type FilterKey = 'all' | 'downloading' | 'paused' | 'completed' | 'seeding' | 'error'

interface ToastMessage {
  id: number
  message: string
}

const filters: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'downloading', label: 'Downloading' },
  { key: 'paused', label: 'Paused' },
  { key: 'completed', label: 'Completed' },
  { key: 'seeding', label: 'Seeding' },
  { key: 'error', label: 'Errors' }
]

const navItems: Array<{ route: Route; label: string }> = [
  { route: 'downloads', label: 'Downloads' },
  { route: 'settings', label: 'Settings' }
]

// All torrent state and IPC listeners live here, above the routed views, so switching routes
// only swaps what is rendered. Downloads run in the main process and are never touched by it.
function App(): React.JSX.Element {
  const route = useHashRoute()
  const [torrents, setTorrents] = useState<TorrentSnapshot[]>([])
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [magnet, setMagnet] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<FilterKey>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [isAdding, setIsAdding] = useState(false)
  const [isClearing, setIsClearing] = useState(false)
  const [toasts, setToasts] = useState<ToastMessage[]>([])

  const pushError = useCallback((message: string): void => {
    const id = Date.now() + Math.random()
    setToasts((current) => [...current, { id, message }].slice(-4))
    setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id))
    }, 6000)
  }, [])

  const pushTorrentError = useCallback(
    (error: TorrentErrorPayload): void => {
      pushError(error.message)
    },
    [pushError]
  )

  useEffect(() => {
    window.torrent
      .list()
      .then((items) => {
        setTorrents(items)
      })
      .catch((error: unknown) => pushError(normalizeError(error)))

    window.torrent
      .getSettings()
      .then(setSettings)
      .catch((error: unknown) => pushError(normalizeError(error)))

    const removeUpdated = window.torrent.onTorrentUpdated((torrent) => {
      setTorrents((current) => upsertTorrent(current, torrent))
    })
    const removeRemoved = window.torrent.onTorrentRemoved((torrentId) => {
      setTorrents((current) => current.filter((torrent) => torrent.id !== torrentId))
      setSelectedId((current) => (current === torrentId ? null : current))
    })
    const removeError = window.torrent.onTorrentError((error) => pushTorrentError(error))

    return () => {
      removeUpdated()
      removeRemoved()
      removeError()
    }
  }, [pushError, pushTorrentError])

  const selectedTorrent = torrents.find((torrent) => torrent.id === selectedId) ?? null
  const filteredTorrents = torrents.filter((torrent) => {
    const matchesFilter = filter === 'all' || torrent.status === filter
    const matchesSearch = torrent.name.toLowerCase().includes(search.trim().toLowerCase())
    return matchesFilter && matchesSearch
  })
  const totalDownloaded = torrents.reduce((total, torrent) => total + torrent.downloaded, 0)
  const totalDownSpeed = torrents.reduce((total, torrent) => total + torrent.downloadSpeed, 0)
  const totalPeers = torrents.reduce((total, torrent) => total + torrent.numPeers, 0)
  const historyCount = torrents.filter((torrent) =>
    HISTORY_STATUSES.includes(torrent.status)
  ).length

  async function runBusy(id: string | null, action: () => Promise<void>): Promise<void> {
    setBusyId(id)
    try {
      await action()
    } catch (error) {
      pushError(normalizeError(error))
    } finally {
      setBusyId(null)
    }
  }

  async function addMagnet(): Promise<void> {
    const value = magnet.trim()
    if (!value) return
    setIsAdding(true)
    try {
      const torrent = await window.torrent.addMagnet(value)
      setTorrents((current) => upsertTorrent(current, torrent))
      setSelectedId(torrent.id)
      setMagnet('')
    } catch (error) {
      pushError(normalizeError(error))
    } finally {
      setIsAdding(false)
    }
  }

  async function addTorrentFile(): Promise<void> {
    setIsAdding(true)
    try {
      const torrent = await window.torrent.addTorrentFile()
      if (torrent) {
        setTorrents((current) => upsertTorrent(current, torrent))
        setSelectedId(torrent.id)
      }
    } catch (error) {
      pushError(normalizeError(error))
    } finally {
      setIsAdding(false)
    }
  }

  function removeTorrent(id: string): void {
    const torrent = torrents.find((item) => item.id === id)
    if (!torrent) return

    if (settings?.confirmBeforeRemoving !== false) {
      const confirmed = window.confirm(`Remove "${torrent.name}" from the app?`)
      if (!confirmed) return
    }

    const deleteFiles = window.confirm('Also delete downloaded files from disk?')
    if (deleteFiles && settings?.confirmBeforeDeletingFiles !== false) {
      const confirmedDelete = window.confirm(
        'This permanently deletes the torrent files inside its download folder. Continue?'
      )
      if (!confirmedDelete) return
    }

    void runBusy(id, () => window.torrent.remove(id, deleteFiles))
  }

  function cancelTorrent(id: string): void {
    const torrent = torrents.find((item) => item.id === id)
    if (!torrent) return

    const confirmed = window.confirm(
      `Cancel "${torrent.name}"? The download stops and its partial files are deleted.`
    )
    if (!confirmed) return

    void runBusy(id, () => window.torrent.cancel(id))
  }

  async function clearHistory(): Promise<void> {
    if (historyCount === 0) return
    if (settings?.confirmBeforeRemoving !== false) {
      const confirmed = window.confirm(
        `Clear ${historyCount} completed or failed ${historyCount === 1 ? 'entry' : 'entries'} from the list? Downloaded files stay on disk.`
      )
      if (!confirmed) return
    }

    setIsClearing(true)
    try {
      await window.torrent.clearHistory()
    } catch (error) {
      pushError(normalizeError(error))
    } finally {
      setIsClearing(false)
    }
  }

  function updateSettings(next: Partial<AppSettings>): void {
    window.torrent
      .updateSettings(next)
      .then(setSettings)
      .catch((error: unknown) => pushError(normalizeError(error)))
  }

  function chooseDirectory(): void {
    window.torrent
      .chooseDownloadDirectory()
      .then((directory) => {
        if (directory) updateSettings({ downloadDirectory: directory })
      })
      .catch((error: unknown) => pushError(normalizeError(error)))
  }

  return (
    <main className="min-h-screen bg-black text-zinc-100">
      <header className="sticky top-0 z-40 border-b border-zinc-900 bg-black/80 backdrop-blur">
        <div className="flex h-14 w-full items-center gap-8 px-5 lg:px-8">
          <span className="text-sm font-semibold tracking-tight text-white">
            Torrent Downloader
          </span>
          <nav className="flex h-full items-stretch gap-6" aria-label="Sections">
            {navItems.map((item) => (
              <a
                key={item.route}
                href={routeHref(item.route)}
                aria-current={route === item.route ? 'page' : undefined}
                className={`flex items-center border-b-2 text-sm transition focus:outline-none focus-visible:text-white ${
                  route === item.route
                    ? 'border-white text-white'
                    : 'border-transparent text-zinc-500 hover:text-zinc-200'
                }`}
              >
                {item.label}
              </a>
            ))}
          </nav>
          <dl className="ml-auto flex items-center gap-5 text-xs text-zinc-500">
            <Summary label="Speed" value={formatSpeed(totalDownSpeed)} />
            <Summary label="Peers" value={String(totalPeers)} />
            <Summary label="Downloaded" value={formatBytes(totalDownloaded)} />
          </dl>
        </div>
      </header>

      <div className="flex w-full flex-col px-5 pb-6 lg:px-8">
        {route === 'settings' ? (
          <div className="mt-10 w-full">
            <SettingsPanel
              settings={settings}
              onChooseDirectory={chooseDirectory}
              onUpdate={updateSettings}
            />
          </div>
        ) : (
          <>
            <section className="mt-10">
              <h1 className="text-2xl font-semibold tracking-tight text-white">Downloads</h1>
              <p className="mt-1 text-sm text-zinc-500">
                Paste a magnet link or open a .torrent file to start downloading.
              </p>

              <div className="mt-6 flex items-center gap-4 border-b border-zinc-800 transition focus-within:border-zinc-400">
                <input
                  value={magnet}
                  onChange={(event) => setMagnet(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void addMagnet()
                  }}
                  placeholder="magnet:?xt=urn:btih:…"
                  aria-label="Magnet link"
                  className="min-w-0 flex-1 bg-transparent py-3 text-sm text-white outline-none placeholder:text-zinc-700"
                />
                <button
                  type="button"
                  disabled={isAdding || !magnet.trim()}
                  onClick={() => void addMagnet()}
                  className="shrink-0 rounded-full bg-white px-4 py-1.5 text-sm font-medium text-black transition hover:bg-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
                >
                  {isAdding ? 'Adding…' : 'Add'}
                </button>
                <span className="h-4 w-px bg-zinc-800" aria-hidden="true" />
                <button
                  type="button"
                  disabled={isAdding}
                  onClick={() => void addTorrentFile()}
                  className="shrink-0 text-sm text-zinc-400 underline-offset-4 transition hover:text-white hover:underline focus:outline-none focus-visible:underline disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Open .torrent
                </button>
              </div>
            </section>

            <div
              className={`mt-10 grid flex-1 gap-10 ${
                selectedTorrent ? 'xl:grid-cols-[minmax(0,1fr)_380px]' : ''
              }`}
            >
              <section className="min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-zinc-900">
                  <div className="-mb-px flex flex-wrap gap-5" role="tablist" aria-label="Filter">
                    {filters.map((item) => {
                      const isActive = filter === item.key
                      return (
                        <button
                          type="button"
                          role="tab"
                          aria-selected={isActive}
                          key={item.key}
                          onClick={() => setFilter(item.key)}
                          className={`border-b-2 pb-3 text-sm transition focus:outline-none focus-visible:text-white ${
                            isActive
                              ? 'border-white text-white'
                              : 'border-transparent text-zinc-500 hover:text-zinc-200'
                          }`}
                        >
                          {item.label}
                          <span className="ml-1.5 text-xs tabular-nums text-zinc-600">
                            {countByFilter(torrents, item.key)}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  <div className="flex items-center gap-4 pb-3">
                    <input
                      value={search}
                      onChange={(event) => setSearch(event.currentTarget.value)}
                      placeholder="Search…"
                      aria-label="Search by name"
                      className="w-44 bg-transparent text-sm text-white outline-none placeholder:text-zinc-600"
                    />
                    <button
                      type="button"
                      disabled={isClearing || historyCount === 0}
                      onClick={() => void clearHistory()}
                      title="Remove completed and failed torrents from the list"
                      className="whitespace-nowrap text-sm text-zinc-400 underline-offset-4 transition hover:text-white hover:underline focus:outline-none focus-visible:underline disabled:cursor-not-allowed disabled:text-zinc-700 disabled:hover:no-underline"
                    >
                      Clear history
                    </button>
                  </div>
                </div>

                <TorrentList
                  torrents={filteredTorrents}
                  selectedId={selectedId}
                  busyId={busyId}
                  emptyTitle={torrents.length === 0 ? 'No torrents yet' : 'Nothing here'}
                  emptyHint={
                    torrents.length === 0
                      ? 'Added torrents will show up here.'
                      : 'No torrents match this filter or search.'
                  }
                  onSelect={(id) => setSelectedId((current) => (current === id ? null : id))}
                  onPause={(id) => void runBusy(id, () => window.torrent.pause(id))}
                  onResume={(id) => void runBusy(id, () => window.torrent.resume(id))}
                  onReveal={(id) => void runBusy(id, () => window.torrent.revealInFolder(id))}
                  onCancel={cancelTorrent}
                  onRemove={removeTorrent}
                />
              </section>

              {selectedTorrent ? (
                <div className="border-t border-zinc-900 pt-8 xl:border-l xl:border-t-0 xl:pl-10 xl:pt-0">
                  <TorrentDetails
                    torrent={selectedTorrent}
                    busyId={busyId}
                    onClose={() => setSelectedId(null)}
                    onVerify={(id) => void runBusy(id, () => window.torrent.verify(id))}
                    onSelectFile={(torrentId, fileIndex) =>
                      void runBusy(torrentId, () => window.torrent.selectFile(torrentId, fileIndex))
                    }
                    onDeselectFile={(torrentId, fileIndex) =>
                      void runBusy(torrentId, () =>
                        window.torrent.deselectFile(torrentId, fileIndex)
                      )
                    }
                    onRevealFile={(torrentId, fileIndex) =>
                      void runBusy(torrentId, () =>
                        window.torrent.revealInFolder(torrentId, fileIndex)
                      )
                    }
                  />
                </div>
              ) : null}
            </div>
          </>
        )}
      </div>

      <div className="fixed bottom-4 right-4 z-50 w-[min(420px,calc(100vw-2rem))] space-y-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="rounded-xl border border-red-500/30 bg-red-950/90 p-3 text-sm text-red-100 shadow-xl"
          >
            {toast.message}
          </div>
        ))}
      </div>
    </main>
  )
}

function Summary({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="flex items-baseline gap-1.5">
      <dt>{label}</dt>
      <dd className="font-medium tabular-nums text-zinc-200">{value}</dd>
    </div>
  )
}

function upsertTorrent(torrents: TorrentSnapshot[], torrent: TorrentSnapshot): TorrentSnapshot[] {
  const exists = torrents.some((item) => item.id === torrent.id)
  const next = exists
    ? torrents.map((item) => (item.id === torrent.id ? torrent : item))
    : [torrent, ...torrents]
  return next.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

function countByFilter(torrents: TorrentSnapshot[], filter: FilterKey): number {
  if (filter === 'all') return torrents.length
  return torrents.filter((torrent) => torrent.status === filter).length
}

function normalizeError(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return 'Unexpected error'
}

export default App
