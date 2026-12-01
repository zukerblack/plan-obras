import { app, BrowserWindow, ipcMain, nativeTheme, net, protocol, shell, screen } from 'electron'
import { join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { registerIpc, queueOpenIfc, seedIfEmpty } from './ipc'
import { dataDir } from './settings'
import { loadAll } from './db'
import { resumePending } from './queue'

type ThemeMode = 'light' | 'dark' | 'system'

// Testes automatizados usam uma pasta de perfil separada.
if (process.env.PLANOBRAS_USER_DATA) app.setPath('userData', process.env.PLANOBRAS_USER_DATA)

// planobras://data/<caminho> serve arquivos da pasta de dados (fragments, índices) para a interface.
protocol.registerSchemesAsPrivileged([
  { scheme: 'planobras', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
])

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv) => {
    const w = BrowserWindow.getAllWindows()[0]
    if (w) {
      if (w.isMinimized()) w.restore()
      w.focus()
    }
    queueOpenIfc(argv.slice(1))
  })
}

const boundsFile = () => join(app.getPath('userData'), 'window.json')

function loadBounds(): { x?: number; y?: number; width: number; height: number; maximized?: boolean } {
  try {
    const b = JSON.parse(readFileSync(boundsFile(), 'utf8'))
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea
      return b.x >= a.x - 50 && b.y >= a.y - 50 && b.x < a.x + a.width && b.y < a.y + a.height
    })
    return visible ? b : { width: b.width, height: b.height, maximized: b.maximized }
  } catch {
    return { width: 1600, height: 950, maximized: true }
  }
}

function createWindow(): void {
  const bounds = loadBounds()
  const win = new BrowserWindow({
    ...bounds,
    minWidth: 1100,
    minHeight: 700,
    frame: false,
    show: false,
    title: 'Plan Obras',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1d21' : '#f2f2f6',
    icon: join(__dirname, '../../build/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: false
    }
  })

  win.once('ready-to-show', () => {
    if (bounds.maximized) win.maximize()
    win.show()
  })
  win.on('maximize', () => win.webContents.send('window:maximized', true))
  win.on('unmaximize', () => win.webContents.send('window:maximized', false))
  win.on('close', () => {
    try {
      writeFileSync(boundsFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }))
    } catch {
      /* ignora */
    }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

const fromEvent = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender)

ipcMain.on('window:minimize', (e) => fromEvent(e)?.minimize())
ipcMain.on('window:toggle-maximize', (e) => {
  const w = fromEvent(e)
  if (!w) return
  if (w.isMaximized()) w.unmaximize()
  else w.maximize()
})
ipcMain.on('window:close', (e) => fromEvent(e)?.close())
ipcMain.handle('window:is-maximized', (e) => fromEvent(e)?.isMaximized() ?? false)
ipcMain.on('theme:set', (_e, mode: ThemeMode) => {
  nativeTheme.themeSource = mode
})

app.whenReady().then(() => {
  protocol.handle('planobras', async (request) => {
    const url = new URL(request.url)
    const root = normalize(dataDir())
    const target = normalize(join(root, decodeURIComponent(url.pathname)))
    if (url.host !== 'data' || !(target + sep).startsWith(root + sep) || !existsSync(target)) {
      return new Response('Não encontrado', { status: 404 })
    }
    const res = await net.fetch(pathToFileURL(target).toString())
    const headers = new Headers(res.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    headers.set('Cache-Control', 'no-cache')
    return new Response(res.body, { status: res.status, headers })
  })

  registerIpc()
  seedIfEmpty()
  resumePending(loadAll().files)
  createWindow()
  queueOpenIfc(process.argv.slice(1))

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
