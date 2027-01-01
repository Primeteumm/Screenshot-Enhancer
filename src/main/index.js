const { app, ipcMain, dialog, shell, clipboard, nativeImage, screen, globalShortcut, powerMonitor } = require('electron')
const { execFile } = require('child_process')
const fs = require('fs')
const path = require('path')

const config = require('./config')
const store = require('./store')
const previewManager = require('./previewManager')
const clipboardWatcher = require('./clipboardWatcher')
const folderWatcher = require('./folderWatcher')
const settingsWindow = require('./settingsWindow')
const editorWindow = require('./editorWindow')
const tray = require('./tray')
const capture = require('./capture')
const i18n = require('./i18n')
const { t } = i18n

const ASSETS = path.join(__dirname, '..', '..', 'assets')
// Kilit acildiktan sonra pencereyi yenilemeden once beklenen sure (ms):
// Windows giris masaustunden kullanici masaustune gecisi bitirmeden yaratilan
// pencere ayni bozuk girdi durumuna dusebilir.
const UNLOCK_RECYCLE_DELAY = 1500

app.setAppUserModelId('com.enesaydin.screenshotenhancer')
global.__isQuitting = false

// Chromium'un pencere ortulme takibi: pencerenin ustu tamamen baska bir
// pencereyle kapandiginda (Win+Shift+S alinti katmani, tam ekran video/oyun,
// uygulamanin kendi bolge secim katmani...) onizleme penceresini "gizli"
// sayiyor ve ortu kalktiktan sonra bu tiklama gecirgen pencere icin durumu
// geri almiyor. Kart son karesiyle ekranda kaliyor ama sayfaya tek bir fare
// olayi ulasmiyor: dugmeler ve surukle-birak kalici olarak olu (olculdu: tam
// ekran bir pencere 1.5 sn ortup kalkinca kart bir daha tiklanmiyor; bu
// ozellik kapaliyken dort senaryonun dordu de tiklaniyor; sag-orta, imlec
// yani ve sag-alt yerlesimlerde ayni). app hazir olmadan verilmeli.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  main()
}

function main() {
  app.on('second-instance', () => settingsWindow.show())
  // Tepside yasayan bir uygulama: bu dinleyicinin varligi, tum pencereler
  // kapandiginda Electron'un uygulamadan cikmasini engeller.
  app.on('window-all-closed', () => {})

  app.whenReady().then(() => {
    const firstRun = !fs.existsSync(config.file)
    config.load()
    if (firstRun) config.save()
    store.init()

    capture.registerIpc()
    editorWindow.registerIpc()
    tray.create({
      quit: quitApp,
      testPreview: showTestPreview,
      showLast: showLastCapture,
      captureRegion: () => takeCapture('region'),
      captureScreen: () => takeCapture('screen'),
      setPaused: paused => config.update({ capture: { paused } })
    })

    registerIpc()
    applyWatchers()
    applyLaunchAtLogin()
    applyShortcuts()
    config.on('change', () => {
      applyWatchers()
      applyLaunchAtLogin()
      applyShortcuts()
      previewManager.applyConfig()
      settingsWindow.broadcast('settings:changed', config.get())
    })

    // Kilit ekranindan donuste onizleme penceresi fare girdisi almiyor:
    // kartlar gorunuyor ama dugmeler ve surukle-birak olu, ancak uygulama
    // yeniden baslatilinca duzeliyor. Bolge secim katmaninda olculen ayni
    // Windows girdi bozulmasi (bkz. previewManager.reset); cozum de ayni.
    powerMonitor.on('unlock-screen', () => {
      if (process.env.SE_DEBUG) console.log('[kilit] unlock-screen')
      setTimeout(recyclePreview, UNLOCK_RECYCLE_DELAY)
    })

    const startedHidden = process.argv.includes('--hidden') || app.getLoginItemSettings().wasOpenedAtLogin
    // Ilk calistirmada kullanici uygulamanin acildigini gorsun.
    if (!startedHidden && (firstRun || !config.get().general.startHidden)) settingsWindow.show()
  })
}

function quitApp() {
  global.__isQuitting = true
  capture.closeOverlay()
  clipboardWatcher.stop()
  folderWatcher.stop()
  globalShortcut.unregisterAll()
  app.quit()
}

/* ---------------- yakalama ---------------- */

// Pano ve klasor olaylari ayni ekran goruntusunu iki kez uretmesin diye
// son yakalamalar kisa sure hafizada tutulur.
const recentCaptures = []

let lastCapture = null

function rememberCapture(record) {
  lastCapture = record
  recentCaptures.push(record)
  const cutoff = Date.now() - 8000
  while (recentCaptures.length && recentCaptures[0].createdAt < cutoff) recentCaptures.shift()
}

function findDuplicate(width, height) {
  const cutoff = Date.now() - 5000
  for (let i = recentCaptures.length - 1; i >= 0; i--) {
    const record = recentCaptures[i]
    if (record.createdAt < cutoff) break
    // Duzenlenmis kart asil dosyaya baglanirsa duzenleme silinirdi.
    if (record.edited) continue
    if (record.width === width && record.height === height) return record
  }
  return null
}

// Ayar penceresindeki her kaydirici hareketi config degistirir; izleyicileri
// yalnizca kendilerini ilgilendiren ayar degistiginde yeniden kur.
let watcherState = ''

function applyWatchers() {
  const capture = config.get().capture
  const signature = JSON.stringify([
    capture.watchClipboard,
    capture.pollInterval,
    capture.watchFolders,
    capture.extraFolders,
    capture.paused
  ])
  if (signature === watcherState) return
  watcherState = signature

  if (capture.watchClipboard && !capture.paused) clipboardWatcher.start(capture.pollInterval)
  else clipboardWatcher.stop()

  if (capture.watchFolders && !capture.paused) folderWatcher.start(capture.extraFolders)
  else folderWatcher.stop()
}

clipboardWatcher.on('image', (image, meta) => {
  const capture = config.get().capture
  // Ekran goruntusu modunda: panoda metin/HTML de varsa bu bir kopyala-yapistir
  // islemidir (ornegin tarayicidan resim kopyalama), ekran goruntusu degil.
  if (capture.clipboardMode === 'screenshots' && (meta.textOnClipboard || meta.htmlOnClipboard)) return

  try {
    const record = store.saveImage(image, { source: 'clipboard' })
    record.cursorPoint = screen.getCursorScreenPoint()
    rememberCapture(record)
    previewManager.add(record)
  } catch (err) {
    console.error('[capture] pano goruntusu kaydedilemedi:', err.message)
  }
})

folderWatcher.on('file', filePath => {
  let image
  try {
    image = nativeImage.createFromPath(filePath)
  } catch {
    return
  }
  if (!image || image.isEmpty()) return
  const size = image.getSize()

  // Win+PrtSc hem panoya kopyalar hem dosyaya yazar: ayni kareyi iki kez gosterme,
  // bunun yerine mevcut karti gercek dosyaya bagla (surukleyince o dosya gider).
  const duplicate = findDuplicate(size.width, size.height)
  if (duplicate) {
    store.relink(duplicate, filePath)
    return
  }

  const record = store.adoptFile(filePath, { source: 'file' })
  if (!record) return
  record.cursorPoint = screen.getCursorScreenPoint()
  rememberCapture(record)
  previewManager.add(record)
})

function showTestPreview() {
  const image = nativeImage.createFromPath(path.join(ASSETS, 'sample.png'))
  if (image.isEmpty()) return
  const record = store.saveImage(image, { source: 'test' })
  record.cursorPoint = screen.getCursorScreenPoint()
  previewManager.add(record)
}

/* ---------------- global kisayollar ---------------- */

// Kaydedilemeyen kisayollar (baska bir uygulama kapmis olabilir) ayar
// penceresinde uyari olarak gosterilir.
let shortcutErrors = []

function showLastCapture() {
  if (!store.revive(lastCapture)) return
  lastCapture.cursorPoint = screen.getCursorScreenPoint()
  previewManager.add(lastCapture)
}

function togglePause() {
  config.update({ capture: { paused: !config.get().capture.paused } })
}

// Uygulamanin kendi ekran goruntusu. Duraklatma yalnizca izleyicileri kapatir;
// kullanicinin acikca istedigi bu yakalama her zaman calisir.
let capturing = false

// Bolge secim katmani kapandiktan sonra onizleme penceresi fare girdisi
// almiyor (bkz. previewManager.reset). Pencereyi yenileyip o sirada ekranda
// duran kartlari sessizce geri koyuyoruz.
function recyclePreview() {
  if (process.env.SE_DEBUG) console.log('[kilit] onizleme penceresi yenileniyor')
  for (const id of previewManager.reset()) {
    const record = store.get(id)
    if (record) previewManager.add(record, { silent: true })
  }
}

async function takeCapture(mode) {
  if (capturing) return
  capturing = true
  try {
    const image = await capture.capture(mode)
    if (mode === 'region') recyclePreview()
    if (!image || image.isEmpty()) return
    const record = store.saveImage(image, { source: 'capture' })
    // Windows'un kendi kisayollarindaki gibi pano da dolsun; kendi
    // yazdigimiz goruntu izleyiciyi tekrar tetiklemesin.
    clipboardWatcher.suppress(image)
    clipboard.writeImage(image)
    record.cursorPoint = screen.getCursorScreenPoint()
    rememberCapture(record)
    previewManager.add(record)
  } catch (err) {
    console.error('[capture]', err.message)
  } finally {
    capturing = false
  }
}

function applyShortcuts() {
  globalShortcut.unregisterAll()
  shortcutErrors = []
  const shortcuts = config.get().shortcuts
  if (!shortcuts.enabled) return

  const bind = (accelerator, handler) => {
    if (!accelerator) return
    try {
      if (!globalShortcut.register(accelerator, handler)) shortcutErrors.push(accelerator)
    } catch {
      shortcutErrors.push(accelerator)
    }
  }
  bind(shortcuts.captureRegion, () => takeCapture('region'))
  bind(shortcuts.captureScreen, () => takeCapture('screen'))
  bind(shortcuts.showLast, showLastCapture)
  bind(shortcuts.togglePause, togglePause)
}

/* ---------------- OCR ---------------- */

// Windows OCR motorunun kabul ettigi en buyuk kenar.
const OCR_MAX_EDGE = 10000
// Buyutulmus goruntunun ust siniri: buyudukce hem PNG yazimi hem tanima yavaslar.
const OCR_PIXEL_BUDGET = 8e6

// Tanima dogrudan metnin piksel yuksekligine bagli. Ekrandaki 12-13 px'lik
// yaziyi ham haliyle vermek hatali okumaya yol aciyor; buyutmek belirgin fark
// yaratiyor (olculdu: 560x200 terminal metninde 1x %94, 4x %100). Renk ters
// cevirme ayni testte 4x'in uzerine bir sey katmadi, o yuzden yapilmiyor.
function prepareForOcr(image) {
  const size = image.getSize()
  if (!size.width || !size.height) return image
  const byPixels = Math.sqrt(OCR_PIXEL_BUDGET / (size.width * size.height))
  const byEdge = OCR_MAX_EDGE / Math.max(size.width, size.height)
  const scale = Math.max(1, Math.min(4, byPixels, byEdge))
  if (scale < 1.1) return image
  return image.resize({
    width: Math.round(size.width * scale),
    height: Math.round(size.height * scale),
    quality: 'best'
  })
}

function runOcr(filePath) {
  return new Promise(resolve => {
    // Paketli surumde betik asar arsivinin icinde kalirsa PowerShell okuyamaz;
    // electron-builder asarUnpack ile disari cikariyor.
    const script = path
      .join(__dirname, '..', '..', 'scripts', 'ocr.ps1')
      .replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep)
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Path', filePath],
      { timeout: 40000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (error, stdout) => resolve(error ? null : String(stdout).trim())
    )
  })
}

async function readTextFromImage(filePath) {
  let image
  try {
    image = nativeImage.createFromPath(filePath)
  } catch {
    return null
  }
  if (!image || image.isEmpty()) return null

  const prepared = prepareForOcr(image)
  if (prepared === image) return runOcr(filePath)

  // Buyutulmus kopya gecici bir dosyaya yazilir; asil yakalama dosyasi
  // hicbir zaman degistirilmez.
  const temp = path.join(app.getPath('temp'), 'se-ocr-' + Date.now() + '.png')
  try {
    fs.writeFileSync(temp, prepared.toPNG())
    return await runOcr(temp)
  } catch {
    return runOcr(filePath)
  } finally {
    try { fs.unlinkSync(temp) } catch { /* onemsiz */ }
  }
}

/* ---------------- baslangicta calistir ---------------- */

let lastLaunchAtLogin = null

function applyLaunchAtLogin() {
  const wanted = config.get().general.launchAtLogin
  if (wanted === lastLaunchAtLogin) return
  lastLaunchAtLogin = wanted
  try {
    app.setLoginItemSettings({
      openAtLogin: wanted,
      // Paketlenmemis calismada electron.exe kaydedilirse ise yaramaz;
      // yine de gelistirme sirasinda ayari denemeye izin veriyoruz.
      path: process.execPath,
      args: app.isPackaged ? ['--hidden'] : [path.resolve(process.argv[1] || '.'), '--hidden']
    })
  } catch (err) {
    console.error('[autostart]', err.message)
  }
}

/* ---------------- ekranlar ---------------- */

function listDisplays() {
  const primary = screen.getPrimaryDisplay().id
  return screen.getAllDisplays().map((display, index) => ({
    id: String(display.id),
    label: t('display.label', { n: index + 1, size: display.size.width + 'x' + display.size.height }) +
      (display.id === primary ? t('display.primary') : '')
  }))
}

/* ---------------- IPC ---------------- */

const handledEdits = new WeakSet()

function registerIpc() {
  // Pencereler acilirken dili esli olarak sorar; ilk karede dogru metin cizilsin.
  ipcMain.on('i18n:lang', event => { event.returnValue = i18n.lang() })

  /* --- onizleme penceresi --- */
  ipcMain.on('preview:ready', () => previewManager.onRendererReady())

  ipcMain.on('preview:hitboxes', (event, rects) => previewManager.setHitboxes(rects))

  ipcMain.on('preview:move-start', () => previewManager.startMove())
  ipcMain.on('preview:move-end', () => previewManager.endMove())

  ipcMain.on('preview:state', (event, payload) => {
    const record = store.get(payload && payload.id)
    if (record) previewManager.setCardState(record, payload.state)
  })

  ipcMain.on('preview:removed', (event, id) => {
    previewManager.onCardRemoved(id)
    // Kapatilan kart kisayolla tekrar gosterilirse sabitsiz ve secimsiz baslasin.
    const record = store.get(id)
    if (record) previewManager.setCardState(record, {})
    store.remove(id, false)
  })

  // ids: tek kart ya da secili kartlarin tamami
  ipcMain.on('preview:drag', (event, ids) => {
    const list = (Array.isArray(ids) ? ids : [ids])
      .map(id => store.get(id))
      .filter(record => record && fs.existsSync(record.filePath))
    if (!list.length) return

    try {
      const icon = nativeImage.createFromPath(list[0].filePath).resize({ width: 128, quality: 'good' })
      // Surukleme boyunca pencere etkilesime acik kalmali.
      previewManager.beginDrag()
      // startDrag, Windows surukleme dongusu bitene kadar geri donmez.
      event.sender.startDrag(
        list.length > 1
          ? { files: list.map(record => record.filePath), icon }
          : { file: list[0].filePath, icon }
      )
    } catch (err) {
      console.error('[drag]', err.message)
    }
    previewManager.endDrag()
    event.sender.send('preview:dragend', list.map(record => record.id))
  })

  ipcMain.handle('preview:action', async (event, payload) => {
    const record = store.get(payload && payload.id)
    if (!record) return { ok: false }

    switch (payload.action) {
      case 'copy': {
        const image = nativeImage.createFromPath(record.filePath)
        if (image.isEmpty()) return { ok: false }
        clipboardWatcher.suppress(image)
        clipboard.writeImage(image)
        return { ok: true, message: t('action.copied') }
      }
      case 'open': {
        await shell.openPath(record.filePath)
        return { ok: true }
      }
      case 'edit': {
        if (!fs.existsSync(record.filePath)) return { ok: false }
        // Pencere kapanana kadar bekler; bu sirada kartin sayaci durur.
        const image = await editorWindow.open(record)
        if (!image) return { ok: false }
        // Ayni pencereyi iki kez isteyen cagrilar tek sonucu paylasir.
        if (!handledEdits.has(image)) {
          handledEdits.add(image)
          store.replaceImage(record, image)
          clipboardWatcher.suppress(image)
          clipboard.writeImage(image)
          previewManager.update(record)
        }
        return { ok: true, message: t('action.copied') }
      }
      case 'reveal': {
        shell.showItemInFolder(record.filePath)
        return { ok: true }
      }
      case 'ocr': {
        const text = await readTextFromImage(record.filePath)
        if (text === null) return { ok: false, message: t('action.ocrUnavailable') }
        if (!text) return { ok: false, message: t('action.noText') }
        clipboardWatcher.suppress(null)
        clipboard.writeText(text)
        return { ok: true, message: t('action.textCopied') }
      }
      case 'save': {
        const result = await dialog.showSaveDialog({
          title: t('dialog.save'),
          defaultPath: path.join(app.getPath('pictures'), record.fileName),
          filters: [{ name: 'PNG', extensions: ['png'] }]
        })
        if (result.canceled || !result.filePath) return { ok: false }
        fs.copyFileSync(record.filePath, result.filePath)
        return { ok: true, message: t('action.saved') }
      }
      default:
        return { ok: false }
    }
  })

  /* --- ayarlar penceresi --- */
  ipcMain.handle('settings:get', () => ({
    config: config.get(),
    watchedFolders: folderWatcher.folders.length ? folderWatcher.folders : folderWatcher.defaultFolders(),
    stats: store.stats(),
    displays: listDisplays(),
    shortcutErrors,
    packaged: app.isPackaged,
    version: app.getVersion()
  }))

  ipcMain.handle('settings:update', (event, patch) => config.update(patch))
  ipcMain.handle('settings:reset', () => config.reset())
  ipcMain.handle('settings:test', () => {
    showTestPreview()
    return true
  })

  ipcMain.handle('settings:chooseFolder', async () => {
    const result = await dialog.showOpenDialog(settingsWindow.get() || undefined, {
      title: t('dialog.chooseFolder'),
      properties: ['openDirectory']
    })
    if (result.canceled || !result.filePaths.length) return null
    return result.filePaths[0]
  })

  ipcMain.handle('settings:openCaptures', () => shell.openPath(store.dir))
  ipcMain.handle('settings:clearCaptures', () => {
    store.clearAll()
    return store.stats()
  })

  ipcMain.on('window:minimize', () => settingsWindow.get()?.minimize())
  ipcMain.on('window:close', () => settingsWindow.get()?.hide())
}
