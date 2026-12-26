import { BrowserWindow, Notification, app, dialog, powerSaveBlocker, shell } from 'electron'
import { promises as fs } from 'fs'
import { dirname, isAbsolute, join, relative, resolve } from 'path'
import WebTorrent, { type Torrent } from 'webtorrent'
import {
  type AppSettings,
  type TorrentErrorPayload,
  type TorrentFileSnapshot,
  type TorrentSnapshot,
  type TorrentStatus,
  CANCELLABLE_STATUSES,
  HISTORY_STATUSES,
  TORRENT_CHANNELS
} from '../shared/torrent'

interface PersistedTorrent {
  id: string
  infoHash: string
  magnetURI: string | null
  torrentFilePath: string | null
  name: string
  downloadPath: string
  paused: boolean
  selectedFiles: number[] | null
  createdAt: string
  completedAt: string | null
  error: string | null
  /** Cached .torrent metadata so restarts don't depend on peers to rediscover it. */
  metadataPath?: string | null
  /** Set once the post-download verification has been started, so it only runs once. */
  autoVerified?: boolean
}

interface PersistedState {
  settings: AppSettings
  torrents: PersistedTorrent[]
}

interface AddSource {
  source: string | Buffer
  magnetURI: string | null
  torrentFilePath: string | null
  downloadPath: string
  paused: boolean
}

const UPDATE_INTERVAL_MS = 750
const RESTORE_DELAY_MS = 250
const REMOVE_TIMEOUT_MS = 10_000
const ACTIVITY_CHECK_MS = 2_000
const KEEP_AWAKE_STATUSES: readonly TorrentStatus[] = ['metadata', 'checking', 'downloading']
const INCOMPLETE_STATUSES: readonly TorrentStatus[] = [...KEEP_AWAKE_STATUSES, 'paused']
const MAX_UPLOAD_LIMIT_KBPS = 10_000_000
// Long-lived public trackers; extra peer sources help torrents with few or broken trackers.
const PUBLIC_TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://explodie.org:6969/announce',
  'udp://tracker.dler.org:6969/announce',
  'udp://open.tracker.cl:1337/announce',
  'udp://tracker.moeking.me:6969/announce',
  'https://tracker.tamersunion.org:443/announce'
]
const MAGNET_REGEX = /^magnet:\?(.+)&?$/i
const INFO_HASH_REGEX = /(?:^|[?&])xt=urn:btih:([a-zA-Z0-9]{32}|[a-fA-F0-9]{40})(?:&|$)/

function nowIso(): string {
  return new Date().toISOString()
}

function safeNumber(value: number, fallback = 0): number {
  return Number.isFinite(value) && !Number.isNaN(value) ? value : fallback
}

function safeProgress(value: number): number {
  return Math.min(1, Math.max(0, safeNumber(value)))
}

function safeTimeRemaining(value: number): number | null {
  if (!Number.isFinite(value) || Number.isNaN(value) || value < 0) return null
  return Math.round(value)
}

function formatBytes(value: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let size = Math.max(0, value)
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit += 1
  }
  return `${size.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

function normalizeError(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return 'Unexpected torrent error'
}

function extractInfoHash(magnet: string): string | null {
  const match = magnet.match(INFO_HASH_REGEX)
  return match ? match[1].toLowerCase() : null
}

// Some sites escape the colon in tracker URLs (`udp\://`, `udp%5C%3A//`), which makes them
// unusable. Undo that so the magnet's own trackers work.
function sanitizeMagnet(magnet: string): string {
  return magnet.replace(/%5C(%3A|:)/gi, '%3A').replace(/\\:/g, ':')
}

// Bencoded `private` flag inside the info dict; private torrents must not get extra trackers.
function isPrivateTorrent(source: string | Buffer): boolean {
  return Buffer.isBuffer(source) && source.includes('7:privatei1e')
}

function validateMagnet(magnet: string): string {
  const value = sanitizeMagnet(magnet.trim())
  if (!MAGNET_REGEX.test(value) || !extractInfoHash(value)) {
    throw new Error('Enter a valid magnet link with an info hash.')
  }
  return value
}

function validateId(id: string): string {
  const value = id.trim().toLowerCase()
  if (!/^[a-z0-9]{32,64}$/.test(value)) throw new Error('Invalid torrent id.')
  return value
}

function validateFileIndex(index: number): number {
  if (!Number.isInteger(index) || index < 0) throw new Error('Invalid file index.')
  return index
}

function isPathInside(parent: string, child: string): boolean {
  const resolvedParent = resolve(parent)
  const resolvedChild = resolve(child)
  const rel = relative(resolvedParent, resolvedChild)
  return rel === '' || (!!rel && !rel.startsWith('..') && !isAbsolute(rel))
}

export class TorrentManager {
  private client: WebTorrent | null = null
  private settings: AppSettings
  private readonly sessions = new Map<string, PersistedTorrent>()
  private readonly snapshots = new Map<string, TorrentSnapshot>()
  private readonly updateTimers = new Map<string, NodeJS.Timeout>()
  private readonly statePath: string
  private readonly metadataDir: string
  private readonly noPeersWarned = new Set<string>()
  private activityTimer: NodeJS.Timeout | null = null
  private powerBlockerId: number | null = null
  // Electron can garbage-collect notifications before they are clicked; keep them referenced.
  private readonly notifications = new Set<Notification>()
  private restoreStarted = false

  constructor(private readonly getWindows: () => BrowserWindow[]) {
    this.settings = this.createDefaultSettings()
    this.statePath = join(app.getPath('userData'), 'torrent-client-state.json')
    this.metadataDir = join(app.getPath('userData'), 'torrent-metadata')
  }

  async init(): Promise<void> {
    await this.loadState()
    this.client = new WebTorrent({
      seedOutgoingConnections: this.settings.continueSeedingAfterDownload,
      // utp-native binds a new UDP socket per outgoing peer. On long downloads Windows runs out
      // of socket buffers and it throws ENOBUFS from a timer, crashing the main process.
      utp: false
    })
    this.client.on('error', (error: unknown) => this.emitError(null, normalizeError(error)))
    this.applyUploadLimit()
    this.activityTimer = setInterval(() => this.onActivityTick(), ACTIVITY_CHECK_MS)

    setTimeout(() => {
      this.restoreTorrents().catch((error: unknown) => {
        this.emitError(null, `Failed to restore torrents: ${normalizeError(error)}`)
      })
    }, RESTORE_DELAY_MS)
  }

  list(): TorrentSnapshot[] {
    return [...this.snapshots.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async addMagnet(magnet: string): Promise<TorrentSnapshot> {
    const validMagnet = validateMagnet(magnet)
    const infoHash = extractInfoHash(validMagnet)
    if (infoHash && this.sessions.has(infoHash))
      throw new Error('This torrent is already in the list.')

    return this.addTorrent({
      source: validMagnet,
      magnetURI: validMagnet,
      torrentFilePath: null,
      downloadPath: this.settings.downloadDirectory,
      paused: !this.settings.startDownloadsAutomatically
    })
  }

  async addTorrentFile(): Promise<TorrentSnapshot | null> {
    const result = await dialog.showOpenDialog({
      title: 'Choose torrent file',
      properties: ['openFile'],
      filters: [{ name: 'Torrent files', extensions: ['torrent'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return null

    const torrentFilePath = result.filePaths[0]
    if (!torrentFilePath.toLowerCase().endsWith('.torrent')) {
      throw new Error('Choose a valid .torrent file.')
    }

    const data = await fs.readFile(torrentFilePath)
    return this.addTorrent({
      source: data,
      magnetURI: null,
      torrentFilePath,
      downloadPath: this.settings.downloadDirectory,
      paused: !this.settings.startDownloadsAutomatically
    })
  }

  async pause(id: string): Promise<void> {
    const torrent = await this.getTorrent(id)
    torrent.pause()
    const session = this.getSession(id)
    session.paused = true
    this.updateTorrent(torrent, session)
    await this.saveState()
  }

  async resume(id: string): Promise<void> {
    const torrentId = validateId(id)
    const session = this.getSession(torrentId)
    session.paused = false
    session.error = null

    const torrent = this.findTorrent(torrentId)
    if (!torrent) {
      // WebTorrent destroys a torrent on fatal errors (e.g. disk full); retry by re-adding it.
      await this.restoreSession(session)
      return
    }

    torrent.resume()
    this.updateTorrent(torrent, session)
    await this.saveState()
    if (torrent.ready) await this.checkDiskSpace(torrent, session)
  }

  async remove(id: string, deleteFiles: boolean): Promise<void> {
    await this.removeEntry(validateId(id), deleteFiles)
    await this.saveState()
  }

  async cancel(id: string): Promise<void> {
    const torrentId = validateId(id)
    const snapshot = this.snapshots.get(torrentId)
    if (snapshot && !CANCELLABLE_STATUSES.includes(snapshot.status)) {
      throw new Error('Only active downloads can be cancelled.')
    }
    await this.removeEntry(torrentId, true)
    await this.saveState()
  }

  async clearHistory(): Promise<number> {
    const ids = [...this.snapshots.values()]
      .filter((snapshot) => HISTORY_STATUSES.includes(snapshot.status))
      .map((snapshot) => snapshot.id)

    let removed = 0
    try {
      for (const id of ids) {
        await this.removeEntry(id, false)
        removed++
      }
    } finally {
      await this.saveState()
    }
    return removed
  }

  async selectFile(torrentId: string, fileIndex: number): Promise<void> {
    const torrent = await this.getTorrent(torrentId)
    const index = validateFileIndex(fileIndex)
    const file = torrent.files[index]
    if (!file) throw new Error('File not found.')

    file.select()
    const session = this.getSession(torrentId)
    const selected = this.getSelectedFiles(session, torrent)
    selected.add(index)
    session.selectedFiles = [...selected].sort((a, b) => a - b)
    this.updateTorrent(torrent, session)
    await this.saveState()
  }

  async deselectFile(torrentId: string, fileIndex: number): Promise<void> {
    const torrent = await this.getTorrent(torrentId)
    const index = validateFileIndex(fileIndex)
    const file = torrent.files[index]
    if (!file) throw new Error('File not found.')

    const session = this.getSession(torrentId)
    const selected = this.getSelectedFiles(session, torrent)
    if (selected.size <= 1 && selected.has(index)) {
      throw new Error('At least one file must stay selected.')
    }

    file.deselect()
    selected.delete(index)
    session.selectedFiles = [...selected].sort((a, b) => a - b)
    this.updateTorrent(torrent, session)
    await this.saveState()
  }

  // Re-adding a torrent (without fileModtimes) makes WebTorrent hash every piece already on
  // disk; anything missing or corrupt is marked as needed and downloaded again.
  async verify(id: string): Promise<void> {
    const torrentId = validateId(id)
    const session = this.getSession(torrentId)
    const torrent = this.findTorrent(torrentId)
    if (torrent && !torrent.ready) throw new Error('This torrent is already being checked.')

    if (torrent) await this.removeFromClient(torrent, false)
    this.clearUpdateTimer(torrentId)
    session.error = null
    await this.restoreSession(session)
  }

  async revealInFolder(torrentId: string, fileIndex?: number): Promise<void> {
    const torrent = await this.getTorrent(torrentId)
    const session = this.getSession(torrentId)
    const basePath = resolve(session.downloadPath)

    if (typeof fileIndex === 'number') {
      const index = validateFileIndex(fileIndex)
      const file = torrent.files[index]
      if (!file) throw new Error('File not found.')
      const filePath = resolve(basePath, file.path)
      if (!isPathInside(basePath, filePath)) throw new Error('Refusing to reveal an unsafe path.')
      shell.showItemInFolder(filePath)
      return
    }

    await shell.openPath(basePath)
  }

  async chooseDownloadDirectory(): Promise<string | null> {
    const result = await dialog.showOpenDialog({
      title: 'Choose download folder',
      defaultPath: this.settings.downloadDirectory,
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  }

  getSettings(): AppSettings {
    return { ...this.settings }
  }

  async updateSettings(settings: Partial<AppSettings>): Promise<AppSettings> {
    const next = this.validateSettings(settings)
    this.settings = { ...this.settings, ...next }
    if (this.client) {
      this.client.seedOutgoingConnections = this.settings.continueSeedingAfterDownload
    }
    this.applyUploadLimit()
    await this.saveState()
    return this.getSettings()
  }

  async destroy(): Promise<void> {
    for (const timer of this.updateTimers.values()) clearInterval(timer)
    this.updateTimers.clear()
    if (this.activityTimer) clearInterval(this.activityTimer)
    this.activityTimer = null
    this.releasePowerBlocker()
    for (const window of this.getWindows()) window.setProgressBar(-1)
    await this.saveState()
    if (!this.client || this.client.destroyed) return
    await new Promise<void>((resolvePromise) => {
      this.client?.destroy(() => resolvePromise())
    })
  }

  private async addTorrent(
    input: AddSource,
    existingSession?: PersistedTorrent
  ): Promise<TorrentSnapshot> {
    const client = this.requireClient()
    const createdAt = existingSession?.createdAt ?? nowIso()
    const useExtraTrackers = this.settings.extraTrackers && !isPrivateTorrent(input.source)
    const torrent = client.add(input.source, {
      path: input.downloadPath,
      paused: input.paused,
      deselect: !!existingSession?.selectedFiles,
      ...(useExtraTrackers ? { announce: PUBLIC_TRACKERS } : {})
    })

    const infoHash = await this.waitForInfoHash(torrent)
    const id = infoHash.toLowerCase()
    if (!existingSession && this.sessions.has(id)) {
      await this.removeFromClient(torrent, false)
      throw new Error('This torrent is already in the list.')
    }

    const session: PersistedTorrent = existingSession ?? {
      id,
      infoHash: id,
      magnetURI: input.magnetURI,
      torrentFilePath: input.torrentFilePath,
      name: torrent.name || 'Loading metadata',
      downloadPath: input.downloadPath,
      paused: input.paused,
      selectedFiles: null,
      createdAt,
      completedAt: null,
      error: null
    }

    session.id = id
    session.infoHash = id
    session.magnetURI = torrent.magnetURI ?? session.magnetURI
    session.downloadPath = input.downloadPath
    this.sessions.set(id, session)
    this.attachTorrent(torrent, session)

    if (session.selectedFiles && torrent.files.length > 0) {
      this.applyFileSelection(torrent, session.selectedFiles)
    }

    const snapshot = this.updateTorrent(torrent, session)
    await this.saveState()
    return snapshot
  }

  private async restoreTorrents(): Promise<void> {
    if (this.restoreStarted) return
    this.restoreStarted = true

    for (const session of [...this.sessions.values()]) {
      await this.restoreSession(session)
    }

    await this.saveState()
  }

  private async restoreSession(session: PersistedTorrent): Promise<void> {
    try {
      const source = await this.getRestoreSource(session)
      if (!source) throw new Error('Original torrent source is unavailable.')

      await fs.mkdir(session.downloadPath, { recursive: true })
      await this.addTorrent(
        {
          source,
          magnetURI: session.magnetURI,
          torrentFilePath: session.torrentFilePath,
          downloadPath: session.downloadPath,
          paused: session.paused
        },
        session
      )
    } catch (error) {
      session.error = normalizeError(error)
      const snapshot = this.snapshotFromSession(session)
      this.snapshots.set(session.id, snapshot)
      this.emitUpdated(snapshot)
      this.emitError(session.id, `Restore failed: ${session.error}`)
      await this.saveState()
    }
  }

  // Prefer local metadata (cached or the original .torrent) so a restart never waits on peers.
  private async getRestoreSource(session: PersistedTorrent): Promise<string | Buffer | null> {
    for (const filePath of [session.metadataPath, session.torrentFilePath]) {
      if (!filePath) continue
      try {
        return await fs.readFile(filePath)
      } catch {
        // Fall through to the next source.
      }
    }
    return session.magnetURI ? sanitizeMagnet(session.magnetURI) : null
  }

  private async cacheMetadata(torrent: Torrent, session: PersistedTorrent): Promise<void> {
    if (!torrent.torrentFile || session.metadataPath) return
    const filePath = join(this.metadataDir, `${session.id}.torrent`)
    await fs.mkdir(this.metadataDir, { recursive: true })
    await fs.writeFile(filePath, torrent.torrentFile)
    session.metadataPath = filePath
    await this.saveState()
  }

  // WebTorrent fails (and destroys the torrent) once the disk fills up, so pause up front instead.
  private async checkDiskSpace(torrent: Torrent, session: PersistedTorrent): Promise<void> {
    if (torrent.done || torrent.destroyed) return
    const selected = this.getSelectedFiles(session, torrent)
    const remaining = torrent.files.reduce(
      (total, file, index) =>
        selected.has(index) ? total + Math.max(0, file.length - file.downloaded) : total,
      0
    )

    let free: number
    try {
      const stats = await fs.statfs(session.downloadPath)
      free = stats.bavail * stats.bsize
    } catch {
      return
    }
    if (free >= remaining) return

    torrent.pause()
    session.paused = true
    this.scheduleUpdate(torrent, session)
    await this.saveState()
    const message =
      `Not enough disk space for "${session.name}": needs ${formatBytes(remaining)}, ` +
      `${formatBytes(free)} free. Paused — free up space or deselect files, then resume.`
    this.emitError(session.id, message)
    this.notify('Download paused', message)
  }

  private onActivityTick(): void {
    this.updatePowerBlocker()
    this.updateTaskbarProgress()
  }

  // Overall progress of unfinished downloads on the Windows taskbar icon.
  private updateTaskbarProgress(): void {
    const incomplete = [...this.snapshots.values()].filter((snapshot) =>
      INCOMPLETE_STATUSES.includes(snapshot.status)
    )
    const total = incomplete.reduce((sum, snapshot) => sum + snapshot.length, 0)
    const downloaded = incomplete.reduce((sum, snapshot) => sum + snapshot.downloaded, 0)
    const active = incomplete.some((snapshot) => KEEP_AWAKE_STATUSES.includes(snapshot.status))

    if (incomplete.length === 0) {
      for (const window of this.getWindows()) window.setProgressBar(-1)
      return
    }
    // Sizes are unknown until metadata arrives; show an indeterminate bar meanwhile.
    const known = total > 0
    const mode = !known ? 'indeterminate' : active ? 'normal' : 'paused'
    for (const window of this.getWindows()) {
      window.setProgressBar(known ? downloaded / total : 2, { mode })
    }
  }

  private applyUploadLimit(): void {
    const limit = this.settings.uploadLimitKBps
    this.client?.throttleUpload(limit > 0 ? limit * 1024 : -1)
  }

  private notify(title: string, body: string): void {
    if (!this.settings.notifications || !Notification.isSupported()) return
    const notification = new Notification({ title, body })
    this.notifications.add(notification)
    const release = (): void => {
      this.notifications.delete(notification)
    }
    notification.on('click', () => {
      release()
      const window = this.getWindows()[0]
      if (!window) return
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
    })
    notification.on('close', release)
    notification.show()
  }

  private updatePowerBlocker(): void {
    const active = [...this.snapshots.values()].some((snapshot) =>
      KEEP_AWAKE_STATUSES.includes(snapshot.status)
    )
    if (active && this.powerBlockerId === null) {
      this.powerBlockerId = powerSaveBlocker.start('prevent-app-suspension')
    } else if (!active) {
      this.releasePowerBlocker()
    }
  }

  private releasePowerBlocker(): void {
    if (this.powerBlockerId === null) return
    if (powerSaveBlocker.isStarted(this.powerBlockerId)) powerSaveBlocker.stop(this.powerBlockerId)
    this.powerBlockerId = null
  }

  private attachTorrent(torrent: Torrent, session: PersistedTorrent): void {
    const update = (): void => {
      this.scheduleUpdate(torrent, session)
    }

    torrent.on('infoHash', update)
    torrent.on('metadata', update)
    torrent.on('ready', () => {
      session.name = torrent.name || session.name
      session.magnetURI = torrent.magnetURI ?? session.magnetURI
      if (session.selectedFiles) this.applyFileSelection(torrent, session.selectedFiles)
      update()
      const report = (error: unknown): void => this.emitError(session.id, normalizeError(error))
      this.saveState().catch(report)
      this.cacheMetadata(torrent, session).catch(report)
      this.checkDiskSpace(torrent, session).catch(report)
    })
    // No per-block 'download'/'upload' listeners: they fire hundreds of times a second on fast
    // links, and the interval below already pushes snapshots to the renderer.
    torrent.on('noPeers', () => {
      if (this.noPeersWarned.has(session.id)) return
      this.noPeersWarned.add(session.id)
      this.emitError(
        session.id,
        `No peers found yet for "${session.name}". It will keep looking in the background.`
      )
    })
    torrent.on('done', () => {
      const report = (error: unknown): void => this.emitError(session.id, normalizeError(error))
      const firstCompletion = !session.completedAt

      // Re-hash everything once before calling it complete; missing pieces get downloaded again
      // and 'done' fires a second time when the re-added torrent is really finished.
      if (firstCompletion && this.settings.verifyOnComplete && !session.autoVerified) {
        session.autoVerified = true
        this.saveState().catch(report)
        this.notify('Download finished', `Verifying "${session.name}" before marking it complete…`)
        setImmediate(() => this.verify(session.id).catch(report))
        return
      }

      if (firstCompletion) {
        session.completedAt = nowIso()
        this.notify('Download complete', `"${session.name}" is ready.`)
      }
      if (!this.settings.continueSeedingAfterDownload) {
        torrent.pause()
      }
      update()
      this.saveState().catch(report)
    })
    torrent.on('error', (error: unknown) => {
      session.error = normalizeError(error)
      update()
      // WebTorrent destroys the torrent after an error; stop polling it. Resume retries it.
      this.clearUpdateTimer(session.id)
      this.saveState().catch((saveError: unknown) =>
        this.emitError(session.id, normalizeError(saveError))
      )
      this.emitError(session.id, session.error ?? 'Torrent error')
      this.notify('Download failed', `"${session.name}": ${session.error}`)
    })

    this.clearUpdateTimer(session.id)
    this.updateTimers.set(
      session.id,
      setInterval(() => {
        if (!torrent.destroyed) this.scheduleUpdate(torrent, session)
      }, UPDATE_INTERVAL_MS)
    )
  }

  private scheduleUpdate(torrent: Torrent, session: PersistedTorrent): void {
    const snapshot = this.updateTorrent(torrent, session)
    this.emitUpdated(snapshot)
  }

  private updateTorrent(torrent: Torrent, session: PersistedTorrent): TorrentSnapshot {
    if (torrent.name) session.name = torrent.name
    session.magnetURI = torrent.magnetURI ?? session.magnetURI
    session.paused = torrent.paused

    const snapshot = this.snapshotFromTorrent(torrent, session)
    this.snapshots.set(snapshot.id, snapshot)
    return snapshot
  }

  private snapshotFromTorrent(torrent: Torrent, session: PersistedTorrent): TorrentSnapshot {
    const selected = this.getSelectedFiles(session, torrent)
    const files = torrent.files.map<TorrentFileSnapshot>((file, index) => ({
      index,
      name: file.name || `File ${index + 1}`,
      path: file.path || file.name || `File ${index + 1}`,
      length: safeNumber(file.length),
      downloaded: safeNumber(file.downloaded),
      progress: safeProgress(file.progress),
      selected: selected.has(index)
    }))

    return {
      id: session.id,
      infoHash: torrent.infoHash || session.infoHash,
      name: torrent.name || session.name || 'Loading metadata',
      status: this.getStatus(torrent, session),
      progress: safeProgress(torrent.progress),
      downloaded: safeNumber(torrent.downloaded),
      uploaded: safeNumber(torrent.uploaded),
      length: safeNumber(torrent.length),
      downloadSpeed: torrent.paused ? 0 : safeNumber(torrent.downloadSpeed),
      uploadSpeed: torrent.paused ? 0 : safeNumber(torrent.uploadSpeed),
      ratio: safeNumber(torrent.ratio),
      numPeers: safeNumber(torrent.numPeers),
      timeRemaining: torrent.paused ? null : safeTimeRemaining(torrent.timeRemaining),
      downloadPath: session.downloadPath,
      createdAt: session.createdAt,
      completedAt: session.completedAt,
      error: session.error,
      files
    }
  }

  private snapshotFromSession(session: PersistedTorrent): TorrentSnapshot {
    return {
      id: session.id,
      infoHash: session.infoHash,
      name: session.name || 'Unavailable torrent',
      status: session.error ? 'error' : session.paused ? 'paused' : 'metadata',
      progress: 0,
      downloaded: 0,
      uploaded: 0,
      length: 0,
      downloadSpeed: 0,
      uploadSpeed: 0,
      ratio: 0,
      numPeers: 0,
      timeRemaining: null,
      downloadPath: session.downloadPath,
      createdAt: session.createdAt,
      completedAt: session.completedAt,
      error: session.error,
      files: []
    }
  }

  private getStatus(torrent: Torrent, session: PersistedTorrent): TorrentStatus {
    if (session.error) return 'error'
    if (!torrent.ready) return torrent.metadata ? 'checking' : 'metadata'
    // Finished torrents are paused when seeding is off; they should still read as completed.
    if (torrent.done) {
      return !torrent.paused && this.settings.continueSeedingAfterDownload ? 'seeding' : 'completed'
    }
    if (torrent.paused) return 'paused'
    return 'downloading'
  }

  private getSelectedFiles(session: PersistedTorrent, torrent: Torrent): Set<number> {
    if (session.selectedFiles) return new Set(session.selectedFiles)
    return new Set(torrent.files.map((_, index) => index))
  }

  private applyFileSelection(torrent: Torrent, selectedFiles: number[]): void {
    if (torrent.files.length === 0) return
    const selected = new Set(selectedFiles)
    torrent.files.forEach((file, index) => {
      if (selected.has(index)) file.select()
      else file.deselect()
    })
  }

  private validateDeletionScope(torrent: Torrent, session: PersistedTorrent): void {
    const downloadPath = resolve(session.downloadPath)
    if (!isAbsolute(downloadPath) || downloadPath.length < 4) {
      throw new Error('Refusing to delete from an unsafe download folder.')
    }

    for (const file of torrent.files) {
      const filePath = resolve(downloadPath, file.path)
      if (!isPathInside(downloadPath, filePath)) {
        throw new Error('Refusing to delete files outside the torrent download folder.')
      }
    }
  }

  private async removeEntry(torrentId: string, deleteFiles: boolean): Promise<void> {
    const session = this.getSession(torrentId)
    // Entries that failed to restore never reached the client; drop them from the list anyway.
    const torrent = this.findTorrent(torrentId)
    if (torrent) {
      if (deleteFiles) this.validateDeletionScope(torrent, session)
      await this.removeFromClient(torrent, deleteFiles)
    }

    if (session.metadataPath) await fs.rm(session.metadataPath, { force: true }).catch(() => {})

    this.sessions.delete(torrentId)
    this.snapshots.delete(torrentId)
    this.noPeersWarned.delete(torrentId)
    this.clearUpdateTimer(torrentId)
    this.emitRemoved(torrentId)
    this.updatePowerBlocker()
  }

  private async removeFromClient(torrent: Torrent, deleteFiles: boolean): Promise<void> {
    if (torrent.destroyed) return
    const client = this.requireClient()
    const timedOut = await new Promise<boolean>((resolvePromise, reject) => {
      // The callback can be skipped (e.g. the torrent is destroyed concurrently), so don't hang.
      const timeout = setTimeout(() => resolvePromise(true), REMOVE_TIMEOUT_MS)
      const finish = (error?: Error | null): void => {
        clearTimeout(timeout)
        if (error) reject(error)
        else resolvePromise(false)
      }

      try {
        client.remove(torrent, { destroyStore: deleteFiles }, finish)
      } catch (error) {
        // `remove` throws synchronously when the torrent is already gone; that's the goal anyway.
        if (client.get(torrent))
          finish(error instanceof Error ? error : new Error(normalizeError(error)))
        else finish()
      }
    })

    if (timedOut && deleteFiles) {
      this.emitError(
        null,
        `"${torrent.name || 'Torrent'}" was removed, but some files may still be on disk.`
      )
    }
  }

  private findTorrent(id: string): Torrent | null {
    try {
      return this.requireClient().get(id)
    } catch {
      return null
    }
  }

  private async getTorrent(id: string): Promise<Torrent> {
    const torrent = this.findTorrent(validateId(id))
    if (!torrent) throw new Error('Torrent not found.')
    return torrent
  }

  private getSession(id: string): PersistedTorrent {
    const torrentId = validateId(id)
    const session = this.sessions.get(torrentId)
    if (!session) throw new Error('Torrent session not found.')
    return session
  }

  private async waitForInfoHash(torrent: Torrent): Promise<string> {
    if (torrent.infoHash) return torrent.infoHash
    return new Promise<string>((resolvePromise, reject) => {
      const timeout = setTimeout(() => {
        cleanup()
        reject(new Error('Unable to read torrent info hash.'))
      }, 3000)
      const cleanup = (): void => {
        clearTimeout(timeout)
        torrent.removeListener('infoHash', onInfoHash)
        torrent.removeListener('error', onError)
      }
      const onInfoHash = (infoHash: string): void => {
        cleanup()
        resolvePromise(infoHash)
      }
      const onError = (error: unknown): void => {
        cleanup()
        reject(error)
      }
      torrent.once('infoHash', onInfoHash)
      torrent.once('error', onError)
    })
  }

  private requireClient(): WebTorrent {
    if (!this.client) throw new Error('Torrent engine is not ready.')
    return this.client
  }

  private createDefaultSettings(): AppSettings {
    return {
      downloadDirectory: app.getPath('downloads'),
      startDownloadsAutomatically: true,
      continueSeedingAfterDownload: false,
      confirmBeforeRemoving: true,
      confirmBeforeDeletingFiles: true,
      extraTrackers: true,
      uploadLimitKBps: 0,
      verifyOnComplete: true,
      notifications: true
    }
  }

  private validateSettings(settings: Partial<AppSettings>): Partial<AppSettings> {
    const next: Partial<AppSettings> = {}
    if (typeof settings.downloadDirectory === 'string') {
      const value = settings.downloadDirectory.trim()
      if (!value || !isAbsolute(value)) throw new Error('Download directory must be absolute.')
      next.downloadDirectory = value
    }

    for (const key of [
      'startDownloadsAutomatically',
      'continueSeedingAfterDownload',
      'confirmBeforeRemoving',
      'confirmBeforeDeletingFiles',
      'extraTrackers',
      'verifyOnComplete',
      'notifications'
    ] as const) {
      if (typeof settings[key] === 'boolean') next[key] = settings[key]
    }

    if (settings.uploadLimitKBps !== undefined) {
      const value = settings.uploadLimitKBps
      if (!Number.isInteger(value) || value < 0 || value > MAX_UPLOAD_LIMIT_KBPS) {
        throw new Error('Upload limit must be a whole number of KB/s.')
      }
      next.uploadLimitKBps = value
    }

    return next
  }

  private async loadState(): Promise<void> {
    try {
      const raw = await fs.readFile(this.statePath, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<PersistedState>
      this.settings = {
        ...this.createDefaultSettings(),
        ...(parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {})
      }

      if (Array.isArray(parsed.torrents)) {
        for (const torrent of parsed.torrents) {
          if (typeof torrent.id === 'string' && typeof torrent.infoHash === 'string') {
            this.sessions.set(torrent.id, torrent)
            this.snapshots.set(torrent.id, this.snapshotFromSession(torrent))
          }
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.emitError(null, `Failed to load saved state: ${normalizeError(error)}`)
      }
    }
  }

  private async saveState(): Promise<void> {
    const state: PersistedState = {
      settings: this.settings,
      torrents: [...this.sessions.values()]
    }
    await fs.mkdir(dirname(this.statePath), { recursive: true })
    await fs.writeFile(this.statePath, JSON.stringify(state, null, 2), 'utf-8')
  }

  private clearUpdateTimer(id: string): void {
    const timer = this.updateTimers.get(id)
    if (timer) clearInterval(timer)
    this.updateTimers.delete(id)
  }

  private emitUpdated(torrent: TorrentSnapshot): void {
    for (const window of this.getWindows()) {
      window.webContents.send(TORRENT_CHANNELS.torrentUpdated, torrent)
    }
  }

  private emitRemoved(torrentId: string): void {
    for (const window of this.getWindows()) {
      window.webContents.send(TORRENT_CHANNELS.torrentRemoved, torrentId)
    }
  }

  reportUnexpectedError(error: unknown): void {
    this.emitError(null, `Unexpected error (the app kept running): ${normalizeError(error)}`)
  }

  private emitError(torrentId: string | null, message: string): void {
    const payload: TorrentErrorPayload = { torrentId, message }
    for (const window of this.getWindows()) {
      window.webContents.send(TORRENT_CHANNELS.torrentError, payload)
    }
  }
}
