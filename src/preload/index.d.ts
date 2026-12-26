import type { TorrentApi } from '../shared/torrent'

declare global {
  interface Window {
    torrent: TorrentApi
  }
}
