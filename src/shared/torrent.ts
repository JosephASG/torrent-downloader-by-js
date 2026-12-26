export type TorrentStatus =
  'metadata' | 'checking' | 'downloading' | 'paused' | 'completed' | 'seeding' | 'error'

/** Finished entries that "Clear history" removes from the list (files stay on disk). */
export const HISTORY_STATUSES: readonly TorrentStatus[] = ['completed', 'error']

/** Active entries that can be cancelled (stopped and partial files deleted). */
export const CANCELLABLE_STATUSES: readonly TorrentStatus[] = [
  'metadata',
  'checking',
  'downloading',
  'paused'
]

export interface TorrentFileSnapshot {
  index: number
  name: string
  path: string
  length: number
  downloaded: number
  progress: number
  selected: boolean
}

export interface TorrentSnapshot {
  id: string
  infoHash: string
  name: string
  status: TorrentStatus
  progress: number
  downloaded: number
  uploaded: number
  length: number
  downloadSpeed: number
  uploadSpeed: number
  ratio: number
  numPeers: number
  timeRemaining: number | null
  downloadPath: string
  createdAt: string
  completedAt: string | null
  error: string | null
  files: TorrentFileSnapshot[]
}

export interface AppSettings {
  downloadDirectory: string
  startDownloadsAutomatically: boolean
  continueSeedingAfterDownload: boolean
  confirmBeforeRemoving: boolean
  confirmBeforeDeletingFiles: boolean
  /** Append well-known public trackers to every (non-private) torrent. */
  extraTrackers: boolean
  /** Upload cap in KB/s; 0 means unlimited. */
  uploadLimitKBps: number
  /** Re-check all pieces once when a download first finishes. */
  verifyOnComplete: boolean
  /** Windows notifications for finished or failed downloads. */
  notifications: boolean
}

export interface TorrentErrorPayload {
  torrentId: string | null
  message: string
}

export interface TorrentApi {
  list(): Promise<TorrentSnapshot[]>
  addMagnet(magnet: string): Promise<TorrentSnapshot>
  addTorrentFile(): Promise<TorrentSnapshot | null>
  pause(id: string): Promise<void>
  resume(id: string): Promise<void>
  remove(id: string, deleteFiles: boolean): Promise<void>
  cancel(id: string): Promise<void>
  clearHistory(): Promise<number>
  selectFile(torrentId: string, fileIndex: number): Promise<void>
  deselectFile(torrentId: string, fileIndex: number): Promise<void>
  revealInFolder(torrentId: string, fileIndex?: number): Promise<void>
  verify(id: string): Promise<void>
  chooseDownloadDirectory(): Promise<string | null>
  getSettings(): Promise<AppSettings>
  updateSettings(settings: Partial<AppSettings>): Promise<AppSettings>
  onTorrentUpdated(callback: (torrent: TorrentSnapshot) => void): () => void
  onTorrentRemoved(callback: (torrentId: string) => void): () => void
  onTorrentError(callback: (error: TorrentErrorPayload) => void): () => void
}

export const TORRENT_CHANNELS = {
  list: 'torrent:list',
  addMagnet: 'torrent:add-magnet',
  addTorrentFile: 'torrent:add-torrent-file',
  pause: 'torrent:pause',
  resume: 'torrent:resume',
  remove: 'torrent:remove',
  cancel: 'torrent:cancel',
  clearHistory: 'torrent:clear-history',
  selectFile: 'torrent:select-file',
  deselectFile: 'torrent:deselect-file',
  revealInFolder: 'torrent:reveal-in-folder',
  verify: 'torrent:verify',
  chooseDownloadDirectory: 'torrent:choose-download-directory',
  getSettings: 'torrent:get-settings',
  updateSettings: 'torrent:update-settings',
  torrentUpdated: 'torrent:updated',
  torrentRemoved: 'torrent:removed',
  torrentError: 'torrent:error'
} as const
