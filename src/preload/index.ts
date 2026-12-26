import { contextBridge, ipcRenderer } from 'electron'
import {
  type AppSettings,
  type TorrentApi,
  type TorrentErrorPayload,
  type TorrentSnapshot,
  TORRENT_CHANNELS
} from '../shared/torrent'

const torrentApi: TorrentApi = {
  list: () => ipcRenderer.invoke(TORRENT_CHANNELS.list) as Promise<TorrentSnapshot[]>,
  addMagnet: (magnet) =>
    ipcRenderer.invoke(TORRENT_CHANNELS.addMagnet, magnet) as Promise<TorrentSnapshot>,
  addTorrentFile: () =>
    ipcRenderer.invoke(TORRENT_CHANNELS.addTorrentFile) as Promise<TorrentSnapshot | null>,
  pause: (id) => ipcRenderer.invoke(TORRENT_CHANNELS.pause, id) as Promise<void>,
  resume: (id) => ipcRenderer.invoke(TORRENT_CHANNELS.resume, id) as Promise<void>,
  remove: (id, deleteFiles) =>
    ipcRenderer.invoke(TORRENT_CHANNELS.remove, id, deleteFiles) as Promise<void>,
  cancel: (id) => ipcRenderer.invoke(TORRENT_CHANNELS.cancel, id) as Promise<void>,
  clearHistory: () => ipcRenderer.invoke(TORRENT_CHANNELS.clearHistory) as Promise<number>,
  selectFile: (torrentId, fileIndex) =>
    ipcRenderer.invoke(TORRENT_CHANNELS.selectFile, torrentId, fileIndex) as Promise<void>,
  deselectFile: (torrentId, fileIndex) =>
    ipcRenderer.invoke(TORRENT_CHANNELS.deselectFile, torrentId, fileIndex) as Promise<void>,
  revealInFolder: (torrentId, fileIndex) =>
    ipcRenderer.invoke(TORRENT_CHANNELS.revealInFolder, torrentId, fileIndex) as Promise<void>,
  verify: (id) => ipcRenderer.invoke(TORRENT_CHANNELS.verify, id) as Promise<void>,
  chooseDownloadDirectory: () =>
    ipcRenderer.invoke(TORRENT_CHANNELS.chooseDownloadDirectory) as Promise<string | null>,
  getSettings: () => ipcRenderer.invoke(TORRENT_CHANNELS.getSettings) as Promise<AppSettings>,
  updateSettings: (settings) =>
    ipcRenderer.invoke(TORRENT_CHANNELS.updateSettings, settings) as Promise<AppSettings>,
  onTorrentUpdated: (callback) => {
    const listener = (_: Electron.IpcRendererEvent, torrent: TorrentSnapshot): void =>
      callback(torrent)
    ipcRenderer.on(TORRENT_CHANNELS.torrentUpdated, listener)
    return () => ipcRenderer.removeListener(TORRENT_CHANNELS.torrentUpdated, listener)
  },
  onTorrentRemoved: (callback) => {
    const listener = (_: Electron.IpcRendererEvent, torrentId: string): void => callback(torrentId)
    ipcRenderer.on(TORRENT_CHANNELS.torrentRemoved, listener)
    return () => ipcRenderer.removeListener(TORRENT_CHANNELS.torrentRemoved, listener)
  },
  onTorrentError: (callback) => {
    const listener = (_: Electron.IpcRendererEvent, error: TorrentErrorPayload): void =>
      callback(error)
    ipcRenderer.on(TORRENT_CHANNELS.torrentError, listener)
    return () => ipcRenderer.removeListener(TORRENT_CHANNELS.torrentError, listener)
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('torrent', torrentApi)
} else {
  Object.assign(window, { torrent: torrentApi })
}
