const stage = document.getElementById('stage')
const view = document.getElementById('view')
const viewCtx = view.getContext('2d')
const undoButton = document.getElementById('undo')
const redoButton = document.getElementById('redo')
const doneButton = document.getElementById('done')

const COLORS = ['#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#0a84ff', '#ffffff', '#111111']
const FONT = '"Segoe UI", system-ui, sans-serif'
const MIN_DRAG = 4 // bundan kucuk surukleme tiklama sayilir (goruntu pikseli)

const lang = window.editor.lang

let base = null
// Isaretlemelerin tamami goruntu koordinatinda tutulur; "full" kirpilmamis
// goruntunun islenmis halidir, ekrana yalnizca kirpma alani cizilir.
const full = document.createElement('canvas')
const fullCtx = full.getContext('2d')

// Gecmis: her adim degismez bir { ops, crop } kopyasi.
let history = []
let step = 0
let scale = 1 // goruntu pikseli -> CSS pikseli

let tool = 'arrow'
let color = COLORS[0]
let size = 5
let draft = null
let textInput = null
let finishing = false

const state = () => history[step]

/* ---------------- cizim ---------------- */

function normalize(a, b) {
  const x = Math.max(0, Math.round(Math.min(a.x, b.x)))
  const y = Math.max(0, Math.round(Math.min(a.y, b.y)))
  return {
    x,
    y,
    w: Math.min(base.width, Math.round(Math.max(a.x, b.x))) - x,
    h: Math.min(base.height, Math.round(Math.max(a.y, b.y))) - y
  }
}

function drawArrow(ctx, op) {
  const dx = op.to.x - op.from.x
  const dy = op.to.y - op.from.y
  const length = Math.hypot(dx, dy)
  if (!length) return
  const angle = Math.atan2(dy, dx)
  const head = Math.min(length, op.width * 4.5)
  ctx.beginPath()
  ctx.moveTo(op.from.x, op.from.y)
  // Govde ucun icinde bitsin; yoksa yuvarlak cizgi sonu ucu kutlestirir.
  ctx.lineTo(op.to.x - Math.cos(angle) * head * 0.8, op.to.y - Math.sin(angle) * head * 0.8)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(op.to.x, op.to.y)
  for (const side of [-1, 1]) {
    ctx.lineTo(op.to.x - Math.cos(angle + side * 0.48) * head, op.to.y - Math.sin(angle + side * 0.48) * head)
  }
  ctx.closePath()
  ctx.fill()
}

// Mozaik: alan birkac hucreye kucultulup yumusatmadan geri buyutulur. Hucreler
// bilerek iri; kucuk hucreli mozaikteki yazi geri cozulebiliyor.
function drawBlur(ctx, op, source) {
  const { x, y, w, h } = op.box
  if (w < 1 || h < 1) return
  const cell = Math.max(16, Math.min(w, h) / 6)
  const small = document.createElement('canvas')
  small.width = Math.max(1, Math.round(w / cell))
  small.height = Math.max(1, Math.round(h / cell))
  const smallCtx = small.getContext('2d')
  smallCtx.imageSmoothingQuality = 'high'
  smallCtx.drawImage(source, x, y, w, h, 0, 0, small.width, small.height)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(small, 0, 0, small.width, small.height, x, y, w, h)
}

function drawOp(ctx, op, source) {
  ctx.save()
  ctx.strokeStyle = ctx.fillStyle = op.color || '#000'
  ctx.lineWidth = op.width || 1
  ctx.lineCap = ctx.lineJoin = 'round'
  if (op.type === 'arrow') drawArrow(ctx, op)
  else if (op.type === 'rect') ctx.strokeRect(op.box.x, op.box.y, op.box.w, op.box.h)
  else if (op.type === 'blur') drawBlur(ctx, op, source)
  else if (op.type === 'pen') {
    ctx.beginPath()
    ctx.moveTo(op.points[0].x, op.points[0].y)
    // Tek nokta da yuvarlak uc sayesinde bir benek olarak gorunur.
    for (const point of op.points) ctx.lineTo(point.x, point.y)
    ctx.stroke()
  } else if (op.type === 'text') {
    ctx.font = '600 ' + op.fontSize + 'px ' + FONT
    ctx.textBaseline = 'middle'
    ctx.fillText(op.text, op.at.x, op.at.y + op.fontSize * 0.6)
  }
  ctx.restore()
}

// Yerlesmis isaretlemeleri yeniden isler; surukleme sirasinda cagrilmaz.
function rebuild() {
  fullCtx.clearRect(0, 0, full.width, full.height)
  fullCtx.drawImage(base, 0, 0)
  for (const op of state().ops) drawOp(fullCtx, op, full)
  const { crop } = state()
  view.width = crop.w
  view.height = crop.h
  fit()
  paint()
  undoButton.disabled = step === 0
  redoButton.disabled = step === history.length - 1
  window.editor.setDirty(step > 0)
}

function paint() {
  const { crop } = state()
  viewCtx.setTransform(1, 0, 0, 1, 0, 0)
  viewCtx.clearRect(0, 0, crop.w, crop.h)
  viewCtx.translate(-crop.x, -crop.y)
  viewCtx.drawImage(full, 0, 0)
  if (!draft) return
  if (draft.type !== 'crop') return drawOp(viewCtx, draft, full)
  const { x, y, w, h } = draft.box
  viewCtx.fillStyle = 'rgba(0, 0, 0, 0.55)'
  viewCtx.beginPath()
  viewCtx.rect(crop.x, crop.y, crop.w, crop.h)
  viewCtx.rect(x, y, w, h)
  viewCtx.fill('evenodd')
  viewCtx.strokeStyle = '#fff'
  viewCtx.lineWidth = 1 / scale
  viewCtx.strokeRect(x, y, w, h)
}

function fit() {
  const { crop } = state()
  const pad = 24
  // En fazla bire bir ekran pikseli; kucuk goruntuler bulanik buyutulmesin.
  scale = Math.min(
    1 / window.devicePixelRatio,
    Math.max(1, stage.clientWidth - pad * 2) / crop.w,
    Math.max(1, stage.clientHeight - pad * 2) / crop.h
  )
  view.style.width = crop.w * scale + 'px'
  view.style.height = crop.h * scale + 'px'
}

/* ---------------- gecmis ---------------- */

function commit(patch) {
  history = history.slice(0, step + 1)
  history.push({ ...state(), ...patch })
  step++
  rebuild()
}

function addOp(op) {
  commit({ ops: [...state().ops, op] })
}

function travel(delta) {
  const next = step + delta
  if (draft || next < 0 || next >= history.length) return
  step = next
  rebuild()
}

/* ---------------- fare ---------------- */

function toImage(event) {
  const box = view.getBoundingClientRect()
  const { crop } = state()
  const x = (event.clientX - box.left) / scale
  const y = (event.clientY - box.top) / scale
  return {
    x: crop.x + Math.min(crop.w, Math.max(0, x)),
    y: crop.y + Math.min(crop.h, Math.max(0, y))
  }
}

view.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !base) return
  event.preventDefault()
  if (textInput) return finishText(true)
  const point = toImage(event)
  if (tool === 'text') return startText(point)
  view.setPointerCapture(event.pointerId)
  // Kalinlik ekranda secildigi gibi gorunsun diye olcege bolunur.
  const style = { color, width: size / scale }
  if (tool === 'arrow') draft = { type: 'arrow', from: point, to: point, ...style }
  else if (tool === 'pen') draft = { type: 'pen', points: [point], ...style }
  else draft = { type: tool, start: point, box: normalize(point, point), ...style }
  paint()
})

view.addEventListener('pointermove', event => {
  if (!draft) return
  const point = toImage(event)
  if (draft.type === 'arrow') draft.to = point
  else if (draft.type === 'pen') draft.points.push(...event.getCoalescedEvents().map(toImage))
  else draft.box = normalize(draft.start, point)
  paint()
})

view.addEventListener('pointerup', () => {
  if (!draft) return
  const op = draft
  draft = null
  const { box } = op
  const big = op.type === 'pen' ||
    (op.type === 'arrow'
      ? Math.hypot(op.to.x - op.from.x, op.to.y - op.from.y) >= MIN_DRAG
      : box.w >= MIN_DRAG && box.h >= MIN_DRAG)
  if (!big) return paint()
  if (op.type === 'crop') commit({ crop: box })
  else addOp(op)
})

view.addEventListener('pointercancel', cancelDraft)

function cancelDraft() {
  draft = null
  paint()
}

/* ---------------- metin ---------------- */

function startText(at) {
  const fontSize = (12 + size * 3) / scale
  const input = document.createElement('input')
  input.className = 'text-input'
  input._op = { type: 'text', at, fontSize, color }
  stage.appendChild(input)
  textInput = input
  placeText()
  input.addEventListener('keydown', event => {
    event.stopPropagation()
    if (event.key === 'Enter') finishText(true)
    else if (event.key === 'Escape') finishText(false)
  })
  input.addEventListener('blur', () => finishText(true))
  input.focus()
}

function placeText() {
  if (!textInput) return
  const op = textInput._op
  const { crop } = state()
  const left = view.offsetLeft + (op.at.x - crop.x) * scale
  textInput.style.left = left + 'px'
  textInput.style.top = view.offsetTop + (op.at.y - crop.y) * scale + 'px'
  textInput.style.width = Math.max(60, view.offsetLeft + view.offsetWidth - left) + 'px'
  textInput.style.font = '600 ' + op.fontSize * scale + 'px/1.2 ' + FONT
  textInput.style.color = op.color
}

function finishText(keep) {
  if (!textInput) return
  const input = textInput
  textInput = null // remove() blur tetikler; ikinci kez girilmesin
  const text = input.value.trim()
  input.remove()
  if (keep && text) addOp({ ...input._op, text })
}

/* ---------------- arac cubugu ---------------- */

function markActive() {
  for (const button of document.querySelectorAll('[data-tool]')) button.classList.toggle('active', button.dataset.tool === tool)
  for (const button of document.querySelectorAll('[data-color]')) button.classList.toggle('active', button.dataset.color === color)
  for (const button of document.querySelectorAll('[data-size]')) button.classList.toggle('active', Number(button.dataset.size) === size)
  view.classList.toggle('text', tool === 'text')
}

for (const value of COLORS) {
  const button = document.createElement('button')
  button.dataset.color = value
  button.setAttribute('aria-label', value)
  button.innerHTML = '<i style="--swatch: ' + value + '"></i>'
  document.getElementById('colors').appendChild(button)
}

document.querySelector('.tools').addEventListener('click', event => {
  const button = event.target.closest('button')
  if (!button) return
  if (button.dataset.tool) tool = button.dataset.tool
  if (button.dataset.color) color = button.dataset.color
  if (button.dataset.size) size = Number(button.dataset.size)
  markActive()
})

undoButton.addEventListener('click', () => travel(-1))
redoButton.addEventListener('click', () => travel(1))
doneButton.addEventListener('click', finish)
document.getElementById('btn-close').addEventListener('click', () => window.editor.close())

function finish() {
  if (!base || finishing) return
  finishText(true)
  // Degisiklik yoksa ayni dosyanin kopyasini uretme.
  if (step === 0) return window.editor.close()
  draft = null
  paint()
  finishing = true
  view.toBlob(async blob => {
    if (blob) window.editor.done(new Uint8Array(await blob.arrayBuffer()))
    finishing = false
  }, 'image/png')
}

document.addEventListener('keydown', event => {
  const key = event.key.toLowerCase()
  if (event.ctrlKey) {
    if (key === 'z') travel(event.shiftKey ? 1 : -1)
    else if (key === 'y') travel(1)
    else if (key === 's') finish()
    else return
    event.preventDefault()
    return
  }
  if (event.altKey) return
  if (key === 'escape') return draft ? cancelDraft() : window.editor.close()
  const button = document.querySelector('[data-tool][data-key="' + key.toUpperCase() + '"]')
  if (button) button.click()
})

new ResizeObserver(() => {
  if (!base) return
  fit()
  placeText()
}).observe(stage)

/* ---------------- baslangic ---------------- */

async function init() {
  i18n.applyToDocument(document, lang)
  for (const button of document.querySelectorAll('[data-key]')) button.title += ' (' + button.dataset.key + ')'
  markActive()
  const payload = await window.editor.load()
  document.body.classList.toggle('light', payload.theme === 'light')
  base = await createImageBitmap(new Blob([payload.bytes]))
  full.width = base.width
  full.height = base.height
  history = [{ ops: [], crop: { x: 0, y: 0, w: base.width, h: base.height } }]
  rebuild()
}

init()
