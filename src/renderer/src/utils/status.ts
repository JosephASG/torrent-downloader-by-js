import type { TorrentStatus } from '../../../shared/torrent'

export const statusLabels: Record<TorrentStatus, string> = {
  metadata: 'Fetching metadata',
  checking: 'Checking existing data',
  downloading: 'Downloading',
  paused: 'Paused',
  completed: 'Completed',
  seeding: 'Seeding',
  error: 'Error'
}

export const statusDotClasses: Record<TorrentStatus, string> = {
  metadata: 'bg-zinc-500 animate-pulse',
  checking: 'bg-zinc-300 animate-pulse',
  downloading: 'bg-white',
  paused: 'bg-amber-400',
  completed: 'bg-emerald-400',
  seeding: 'bg-sky-400',
  error: 'bg-red-400'
}
