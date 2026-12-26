import { useState } from 'react'
import type { TorrentSnapshot } from '../../../shared/torrent'
import {
  formatBytes,
  formatDate,
  formatDuration,
  formatPercent,
  formatRatio,
  formatSpeed
} from '../utils/format'
import { statusDotClasses, statusLabels } from '../utils/status'
import { TextButton } from './TorrentList'

interface TorrentDetailsProps {
  torrent: TorrentSnapshot
  busyId: string | null
  onClose(): void
  onVerify(id: string): void
  onSelectFile(torrentId: string, fileIndex: number): void
  onDeselectFile(torrentId: string, fileIndex: number): void
  onRevealFile(torrentId: string, fileIndex: number): void
}

export function TorrentDetails({
  torrent,
  busyId,
  onClose,
  onVerify,
  onSelectFile,
  onDeselectFile,
  onRevealFile
}: TorrentDetailsProps): React.JSX.Element {
  const isBusy = busyId === torrent.id
  const [incompleteOnly, setIncompleteOnly] = useState(false)
  const selectedFiles = torrent.files.filter((file) => file.selected)
  const completeCount = selectedFiles.filter((file) => file.progress >= 1).length
  const emptyCount = selectedFiles.filter((file) => file.downloaded === 0 && file.length > 0).length
  const visibleFiles = incompleteOnly
    ? torrent.files.filter((file) => file.progress < 1)
    : torrent.files
  const canVerify = torrent.status !== 'checking' && torrent.status !== 'metadata'

  return (
    <aside className="min-w-0">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-white [overflow-wrap:anywhere]">
            {torrent.name}
          </h2>
          <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <span className={`h-1.5 w-1.5 rounded-full ${statusDotClasses[torrent.status]}`} />
            {statusLabels[torrent.status]} · {formatPercent(torrent.progress)}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="-mr-1 rounded px-1.5 text-lg leading-none text-zinc-500 transition hover:text-white focus:outline-none focus-visible:text-white"
        >
          ×
        </button>
      </div>

      <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
        <Detail label="Size" value={formatBytes(torrent.length)} />
        <Detail label="Downloaded" value={formatBytes(torrent.downloaded)} />
        <Detail label="Down speed" value={formatSpeed(torrent.downloadSpeed)} />
        <Detail label="Up speed" value={formatSpeed(torrent.uploadSpeed)} />
        <Detail label="Uploaded" value={formatBytes(torrent.uploaded)} />
        <Detail label="Ratio" value={formatRatio(torrent.ratio)} />
        <Detail label="Peers" value={String(torrent.numPeers)} />
        <Detail label="Time left" value={formatDuration(torrent.timeRemaining)} />
        <Detail label="Added" value={formatDate(torrent.createdAt)} />
        <Detail label="Completed" value={formatDate(torrent.completedAt)} />
      </dl>

      <dl className="mt-6 space-y-4 border-t border-zinc-900 pt-6 text-sm">
        <div>
          <dt className="text-xs text-zinc-500">Saved to</dt>
          <dd className="mt-1 break-all font-mono text-xs text-zinc-300">{torrent.downloadPath}</dd>
        </div>
        <div>
          <dt className="text-xs text-zinc-500">Info hash</dt>
          <dd className="mt-1 break-all font-mono text-xs text-zinc-300">
            {torrent.infoHash || 'Waiting for info hash'}
          </dd>
        </div>
      </dl>

      <div className="mt-6 border-t border-zinc-900 pt-6">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500">Files</h3>
          <span className="text-xs">
            <TextButton disabled={isBusy || !canVerify} onClick={() => onVerify(torrent.id)}>
              Verify files
            </TextButton>
          </span>
        </div>

        {torrent.files.length > 0 ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
            <p className="tabular-nums">
              {completeCount} of {selectedFiles.length} complete
              {emptyCount > 0 ? ` · ${emptyCount} not started` : ''}
            </p>
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={incompleteOnly}
                onChange={(event) => setIncompleteOnly(event.currentTarget.checked)}
                className="h-3 w-3 accent-white"
              />
              Incomplete only
            </label>
          </div>
        ) : null}

        {torrent.status === 'checking' ? (
          <p className="mt-2 text-xs text-zinc-400">
            Checking pieces on disk… missing or damaged parts will be downloaded again.
          </p>
        ) : null}

        {torrent.files.length === 0 ? (
          <p className="mt-3 text-sm text-zinc-600">Waiting for metadata…</p>
        ) : (
          <ul className="mt-2 max-h-[420px] divide-y divide-zinc-900 overflow-auto pr-1">
            {visibleFiles.map((file) => (
              <li key={file.index} className="flex items-start gap-3 py-3">
                <input
                  type="checkbox"
                  checked={file.selected}
                  disabled={isBusy}
                  onChange={() => {
                    if (file.selected) onDeselectFile(torrent.id, file.index)
                    else onSelectFile(torrent.id, file.index)
                  }}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-white"
                  aria-label={`Download ${file.name}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <p
                      className={`truncate text-sm ${file.selected ? 'text-zinc-100' : 'text-zinc-500'}`}
                      title={file.path}
                    >
                      {file.name}
                    </p>
                    <span className="shrink-0 text-xs">
                      <TextButton
                        disabled={isBusy}
                        onClick={() => onRevealFile(torrent.id, file.index)}
                      >
                        Show
                      </TextButton>
                    </span>
                  </div>
                  <div className="mt-2 h-0.5 overflow-hidden rounded-full bg-zinc-900">
                    <div
                      className="h-full rounded-full bg-zinc-400"
                      style={{ width: formatPercent(file.progress) }}
                    />
                  </div>
                  <p className="mt-1.5 text-xs tabular-nums text-zinc-600">
                    {formatBytes(file.downloaded)} of {formatBytes(file.length)} ·{' '}
                    {formatPercent(file.progress)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  )
}

function Detail({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-0.5 truncate tabular-nums text-zinc-200">{value}</dd>
    </div>
  )
}
