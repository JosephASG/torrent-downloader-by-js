import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { TorrentManager } from './torrent-manager'
import { TORRENT_CHANNELS } from '../shared/torrent'

let torrentManager: TorrentManager | null = null

// Native networking modules can throw from timers; a stray socket error must not kill hours of
// downloading. Log it, surface it in the UI, and keep the process alive.
process.on('uncaughtException', (error) => {
  console.error('Uncaught exception in main process:', error)
  torrentManager?.reportUnexpectedError(error)
})
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection in main process:', reason)
  torrentManager?.reportUnexpectedError(reason)
})

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 920,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function requireTorrentManager(): TorrentManager {
  if (!torrentManager) throw new Error('Torrent manager is not ready.')
  return torrentManager
}

function registerTorrentIpc(): void {
  ipcMain.handle(TORRENT_CHANNELS.list, () => requireTorrentManager().list())
  ipcMain.handle(TORRENT_CHANNELS.addMagnet, (_, magnet: unknown) => {
    if (typeof magnet !== 'string') throw new Error('Invalid magnet payload.')
    return requireTorrentManager().addMagnet(magnet)
  })
  ipcMain.handle(TORRENT_CHANNELS.addTorrentFile, () => requireTorrentManager().addTorrentFile())
  ipcMain.handle(TORRENT_CHANNELS.pause, (_, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Invalid torrent id.')
    return requireTorrentManager().pause(id)
  })
  ipcMain.handle(TORRENT_CHANNELS.resume, (_, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Invalid torrent id.')
    return requireTorrentManager().resume(id)
  })
  ipcMain.handle(TORRENT_CHANNELS.remove, (_, id: unknown, deleteFiles: unknown) => {
    if (typeof id !== 'string' || typeof deleteFiles !== 'boolean') {
      throw new Error('Invalid remove payload.')
    }
    return requireTorrentManager().remove(id, deleteFiles)
  })
  ipcMain.handle(TORRENT_CHANNELS.cancel, (_, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Invalid torrent id.')
    return requireTorrentManager().cancel(id)
  })
  ipcMain.handle(TORRENT_CHANNELS.clearHistory, () => requireTorrentManager().clearHistory())
  ipcMain.handle(TORRENT_CHANNELS.selectFile, (_, torrentId: unknown, fileIndex: unknown) => {
    if (typeof torrentId !== 'string' || typeof fileIndex !== 'number') {
      throw new Error('Invalid file selection payload.')
    }
    return requireTorrentManager().selectFile(torrentId, fileIndex)
  })
  ipcMain.handle(TORRENT_CHANNELS.deselectFile, (_, torrentId: unknown, fileIndex: unknown) => {
    if (typeof torrentId !== 'string' || typeof fileIndex !== 'number') {
      throw new Error('Invalid file selection payload.')
    }
    return requireTorrentManager().deselectFile(torrentId, fileIndex)
  })
  ipcMain.handle(TORRENT_CHANNELS.revealInFolder, (_, torrentId: unknown, fileIndex: unknown) => {
    if (typeof torrentId !== 'string') throw new Error('Invalid reveal payload.')
    if (typeof fileIndex !== 'undefined' && typeof fileIndex !== 'number') {
      throw new Error('Invalid reveal file index.')
    }
    return requireTorrentManager().revealInFolder(torrentId, fileIndex)
  })
  ipcMain.handle(TORRENT_CHANNELS.verify, (_, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Invalid torrent id.')
    return requireTorrentManager().verify(id)
  })
  ipcMain.handle(TORRENT_CHANNELS.chooseDownloadDirectory, () =>
    requireTorrentManager().chooseDownloadDirectory()
  )
  ipcMain.handle(TORRENT_CHANNELS.getSettings, () => requireTorrentManager().getSettings())
  ipcMain.handle(TORRENT_CHANNELS.updateSettings, (_, settings: unknown) => {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
      throw new Error('Invalid settings payload.')
    }
    return requireTorrentManager().updateSettings(settings)
  })
}

app.whenReady().then(async () => {
  electronApp.setAppUserModelId('com.sacredlabs.torrent-downloader')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  torrentManager = new TorrentManager(() => BrowserWindow.getAllWindows())
  await torrentManager.init()
  registerTorrentIpc()
  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', (event) => {
  if (!torrentManager) return
  event.preventDefault()
  const manager = torrentManager
  torrentManager = null
  manager
    .destroy()
    .catch((error: unknown) => {
      console.error('Failed to shut down torrent manager:', error)
    })
    .finally(() => app.quit())
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
