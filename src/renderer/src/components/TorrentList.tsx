import {
  type TorrentSnapshot,
  type TorrentStatus,
  CANCELLABLE_STATUSES
} from '../../../shared/torrent'
import { statusDotClasses, statusLabels } from '../utils/status'
import {
  formatBytes,
  formatDuration,
  formatPercent,
  formatRatio,
  formatSpeed
} from '../utils/format'

interface TorrentListProps {
  torrents: TorrentSnapshot[]
  selectedId: string | null
  busyId: string | null
  emptyTitle: string
  emptyHint: string
  onSelect(id: string): void
  onPause(id: string): void
  onResume(id: string): void
  onReveal(id: string): void
  onCancel(id: string): void
  onRemove(id: string): void
}

const progressClasses: Record<TorrentStatus, string> = {
  metadata: 'bg-zinc-600',
  checking: 'bg-zinc-400',
  downloading: 'bg-white',
  paused: 'bg-amber-400/70',
  completed: 'bg-emerald-400/70',
  seeding: 'bg-sky-400/70',
  error: 'bg-red-400/70'
}

export function TorrentList({
  torrents,
  selectedId,
  busyId,
  emptyTitle,
  emptyHint,
  onSelect,
  onPause,
  onResume,
  onReveal,
  onCancel,
  onRemove
}: TorrentListProps): React.JSX.Element {
  if (torrents.length === 0) {
    return (
      <div className="py-24 text-center">
        <p className="text-sm text-zinc-300">{emptyTitle}</p>
        <p className="mt-1 text-sm text-zinc-600">{emptyHint}</p>
      </div>
    )
  }

  return (
    <ul className="divide-y divide-zinc-900">
      {torrents.map((torrent) => {
        const isSelected = torrent.id === selectedId
        const isBusy = torrent.id === busyId
        const canPause = torrent.status === 'downloading' || torrent.status === 'metadata'
        const canResume = torrent.status === 'paused' || torrent.status === 'error'
        const canCancel = CANCELLABLE_STATUSES.includes(torrent.status)

        return (
          <li
            key={torrent.id}
            className={`-mx-3 border-l-2 px-3 py-4 transition ${
              isSelected ? 'border-white bg-zinc-950' : 'border-transparent hover:bg-zinc-950/60'
            }`}
          >
            <div className="flex items-start gap-4">
              <button
                type="button"
                onClick={() => onSelect(torrent.id)}
                aria-pressed={isSelected}
                className="min-w-0 flex-1 text-left focus:outline-none focus-visible:underline"
              >
                <p className="truncate text-sm font-medium text-zinc-100">{torrent.name}</p>
                <Meta torrent={torrent} />
              </button>

              <div className="flex shrink-0 items-center gap-3 text-xs">
                {canPause ? (
                  <TextButton disabled={isBusy} onClick={() => onPause(torrent.id)}>
                    Pause
                  </TextButton>
                ) : null}
                {canResume ? (
                  <TextButton disabled={isBusy} onClick={() => onResume(torrent.id)}>
                    {torrent.status === 'error' ? 'Retry' : 'Resume'}
                  </TextButton>
                ) : null}
                <TextButton disabled={isBusy} onClick={() => onReveal(torrent.id)}>
                  Open folder
                </TextButton>
                {canCancel ? (
                  <TextButton danger disabled={isBusy} onClick={() => onCancel(torrent.id)}>
                    Cancel
                  </TextButton>
                ) : (
                  <TextButton danger disabled={isBusy} onClick={() => onRemove(torrent.id)}>
                    Remove
                  </TextButton>
                )}
              </div>
            </div>

            <div className="mt-3 flex items-center gap-3">
              <div className="h-0.5 flex-1 overflow-hidden rounded-full bg-zinc-900">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${progressClasses[torrent.status]}`}
                  style={{ width: formatPercent(torrent.progress) }}
                />
              </div>
              <span className="w-10 text-right text-xs tabular-nums text-zinc-500">
                {formatPercent(torrent.progress)}
              </span>
            </div>

            {torrent.error ? <p className="mt-2 text-xs text-red-300">{torrent.error}</p> : null}
          </li>
        )
      })}
    </ul>
  )
}

// One muted line with only the numbers that matter for the current status.
function Meta({ torrent }: { torrent: TorrentSnapshot }): React.JSX.Element {
  const parts: string[] = []
  const size =
    torrent.length > 0
      ? `${formatBytes(torrent.downloaded)} of ${formatBytes(torrent.length)}`
      : null

  switch (torrent.status) {
    case 'downloading':
      if (size) parts.push(size)
      parts.push(`↓ ${formatSpeed(torrent.downloadSpeed)}`, `↑ ${formatSpeed(torrent.uploadSpeed)}`)
      parts.push(`${torrent.numPeers} peers`)
      if (torrent.timeRemaining !== null)
        parts.push(`${formatDuration(torrent.timeRemaining)} left`)
      break
    case 'metadata':
      parts.push(`${torrent.numPeers} peers`)
      break
    case 'seeding':
      parts.push(formatBytes(torrent.length), `↑ ${formatSpeed(torrent.uploadSpeed)}`)
      parts.push(`ratio ${formatRatio(torrent.ratio)}`)
      break
    case 'completed':
      parts.push(formatBytes(torrent.length))
      break
    default:
      if (size) parts.push(size)
  }

  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-zinc-500">
      <span className="inline-flex items-center gap-1.5 text-zinc-400">
        <span className={`h-1.5 w-1.5 rounded-full ${statusDotClasses[torrent.status]}`} />
        {statusLabels[torrent.status]}
      </span>
      {parts.map((part) => (
        <span key={part} className="tabular-nums before:mr-2 before:content-['·']">
          {part}
        </span>
      ))}
    </p>
  )
}

export function TextButton({
  children,
  danger = false,
  disabled,
  onClick
}: {
  children: React.ReactNode
  danger?: boolean
  disabled?: boolean
  onClick(): void
}): React.JSX.Element {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`whitespace-nowrap underline-offset-4 transition hover:underline focus:outline-none focus-visible:underline disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:no-underline ${
        danger ? 'text-red-300/80 hover:text-red-300' : 'text-zinc-400 hover:text-white'
      }`}
    >
      {children}
    </button>
  )
}
