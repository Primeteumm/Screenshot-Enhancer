const { BrowserWindow, dialog, ipcMain, nativeImage, screen } = require('electron')
const fs = require('fs')
const path = require('path')
const config = require('./config')
const i18n = require('./i18n')
const { t } = i18n

// Baslik + arac cubugu ve goruntunun cevresindeki bosluk (DIP).
const CHROME_H = 42 + 56 + 48
const CHROME_W = 48

// webContents.id -> { record, win, dirty, result, promise }
const sessions = new Map()

// Duzenleyiciyi acar. "Bitti" denirse duzenlenmis goruntuyle, vazgecilirse
// null ile cozulur. Ayni goruntu zaten aciksa o pencere one gelir.
function open(record) {
  const existing = [...sessions.values()].find(session => session.record.id === record.id)
  if (existing) {
    if (existing.win.isMinimized()) existing.win.restore()
    existing.win.focus()
    return existing.promise
  }

  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const area = display.workArea
  const fit = (size, chrome, min, max) =>
    Math.round(Math.min(max * 0.92, Math.max(min, size / display.scaleFactor + chrome)))
  const width = fit(record.width, CHROME_W, 780, area.width)
  const height = fit(record.height, CHROME_H, 480, area.height)

  const win = new BrowserWindow({
    width,
    height,
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    minWidth: 700,
    minHeight: 400,
    show: false,
    frame: false,
    backgroundColor: config.get().preview.theme === 'light' ? '#e9ecf1' : '#111319',
    title: t('editor.title'),
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'editor.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  const session = { record, win, dirty: false, result: null }
  const key = win.webContents.id
  sessions.set(key, session)

  session.promise = new Promise(resolve => {
    win.on('close', event => {
      if (!session.dirty || session.result || global.__isQuitting) return
      const choice = dialog.showMessageBoxSync(win, {
        type: 'warning',
        message: t('editor.discard'),
        buttons: [t('editor.discard.yes'), t('editor.discard.no')],
        defaultId: 1,
        cancelId: 1,
        noLink: true
      })
      if (choice !== 0) event.preventDefault()
    })
    win.on('closed', () => {
      sessions.delete(key)
      resolve(session.result)
    })
  })

  win.loadFile(path.join(__dirname, '..', 'renderer', 'editor', 'index.html'))
  win.once('ready-to-show', () => win.show())
  return session.promise
}

function registerIpc() {
  const find = event => sessions.get(event.sender.id)

  ipcMain.handle('editor:load', event => {
    const session = find(event)
    if (!session) return null
    return {
      bytes: fs.readFileSync(session.record.filePath),
      theme: config.get().preview.theme
    }
  })
  ipcMain.on('editor:dirty', (event, dirty) => {
    const session = find(event)
    if (session) session.dirty = Boolean(dirty)
  })
  ipcMain.on('editor:done', (event, bytes) => {
    const session = find(event)
    if (!session) return
    const image = nativeImage.createFromBuffer(Buffer.from(bytes))
    if (image.isEmpty()) return
    session.result = image
    session.win.close()
  })
  ipcMain.on('editor:close', event => find(event)?.win.close())
}

module.exports = { open, registerIpc }
