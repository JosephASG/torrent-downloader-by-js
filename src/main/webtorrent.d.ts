declare module 'webtorrent' {
  import { EventEmitter } from 'events'

  export interface WebTorrentOptions {
    seedOutgoingConnections?: boolean
    utp?: boolean
  }

  export interface AddTorrentOptions {
    path?: string
    paused?: boolean
    deselect?: boolean
    announce?: string[]
    destroyStoreOnDestroy?: boolean
  }

  export interface RemoveTorrentOptions {
    destroyStore?: boolean
  }

  export interface TorrentFile extends EventEmitter {
    name: string
    path: string
    length: number
    downloaded: number
    progress: number
    select(priority?: number): void
    deselect(): void
  }

  export interface Torrent extends EventEmitter {
    infoHash?: string
    magnetURI?: string
    name?: string
    path: string
    ready: boolean
    paused: boolean
    done: boolean
    destroyed: boolean
    files: TorrentFile[]
    /** Set once metadata is known; `ready` only flips after existing data is verified. */
    metadata: Buffer | null
    torrentFile?: Buffer
    progress: number
    downloaded: number
    uploaded: number
    length: number
    downloadSpeed: number
    uploadSpeed: number
    ratio: number
    numPeers: number
    timeRemaining: number
    pause(): void
    resume(): void
  }

  export default class WebTorrent extends EventEmitter {
    torrents: Torrent[]
    destroyed: boolean
    seedOutgoingConnections: boolean
    constructor(options?: WebTorrentOptions)
    add(
      torrentId: string | Uint8Array | Buffer,
      options?: AddTorrentOptions,
      onTorrent?: (torrent: Torrent) => void
    ): Torrent
    // WebTorrent 1.x: `get` is synchronous and `remove` reports only through its callback.
    get(torrentId: string | Buffer | Torrent): Torrent | null
    remove(
      torrentId: string | Buffer | Torrent,
      options?: RemoveTorrentOptions | null,
      callback?: (error?: Error | null) => void
    ): void
    destroy(callback?: (error?: Error) => void): void
    /** Bytes per second; -1 disables throttling. */
    throttleUpload(rate: number): void | false
  }
}
