const stack = document.getElementById('stack')

const EASINGS = {
  linear: 'linear',
  smooth: 'cubic-bezier(0.4, 0, 0.2, 1)',
  soft: 'cubic-bezier(0.16, 1, 0.3, 1)',
  snappy: 'cubic-bezier(0.22, 1, 0.36, 1)',
  spring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  inOut: 'cubic-bezier(0.65, 0, 0.35, 1)'
}

const ICONS = {
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>',
  save: '<svg viewBox="0 0 24 24"><path d="M12 4v10"/><path d="M8 11l4 4 4-4"/><path d="M5 19h14"/></svg>',
  open: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6"/><path d="M20 4l-8 8"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>',
  reveal: '<svg viewBox="0 0 24 24"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h7A1.5 1.5 0 0 1 19 10v7a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 3 17z"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M15 3l6 6-3 1-4.5 4.5L13 19l-8-8 4.5-.5L14 6z"/><path d="M9 15l-4 4"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M13.5 6.5l4 4"/></svg>',
  ocr: '<svg viewBox="0 0 24 24"><path d="M4 8V5h5"/><path d="M20 8V5h-5"/><path d="M4 16v3h5"/><path d="M20 16v3h-5"/><path d="M8 12h8"/><path d="M8 15h5"/></svg>',
  select: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg>'
}

// Uzun suren islemlerde once bu mesaj gosterilir.
const PENDING = { ocr: 'preview.reading' }

let lang = window.preview.lang

function t(key) {
  return i18n.translate(lang, key)
}

let layout = {
  align: 'right',
  direction: 'up',
  cardW: 220,
  cardMaxH: 220,
  gap: 12,
  pad: 30,
  travel: 56,
  theme: 'dark',
  showToolbar: true,
  opacity: 1,
  sound: { enabled: false, volume: 40 },
  autoHideSeconds: 9,
  animation: { enabled: true, enterDuration: 260, exitDuration: 180, easing: 'smooth', travel: 56 }
}

let maxStack = 3

/* ---------------- yardimcilar ---------------- */

function easing() {
  return EASINGS[layout.animation.easing] || EASINGS.smooth
}

function enterMs() {
  return layout.animation.enabled ? layout.animation.enterDuration : 1
}

function exitMs() {
  return layout.animation.enabled ? layout.animation.exitDuration : 1
}

// Kartin bagli oldugu kenara gore giris/cikis yonu
function shiftY() {
  return layout.direction === 'up' ? layout.travel : -layout.travel
}

function shiftX() {
  return layout.align === 'left' ? -layout.travel : layout.travel
}

// Animasyonun son karesi CSS'teki hedef opakligi ile ayni olmali; aksi halde
// animasyon bitince kart bir anda parlar/soner.
function enterFrames() {
  const end = layout.opacity == null ? 1 : layout.opacity
  switch (layout.animation.type) {
    case 'fade':
      return [{ opacity: 0 }, { opacity: end }]
    case 'pop':
      return [
        { transform: 'scale(0.96)', opacity: 0 },
        { transform: 'scale(1)', opacity: end }
      ]
    case 'side':
      return [
        { transform: 'translateX(' + shiftX() * 0.4 + 'px)', opacity: 0 },
        { transform: 'translateX(0)', opacity: end }
      ]
    default:
      return [
        { transform: 'translateY(' + shiftY() * 0.4 + 'px)', opacity: 0 },
        { transform: 'translateY(0)', opacity: end }
      ]
  }
}

function exitFrames() {
  switch (layout.animation.type) {
    case 'fade':
      return [{}, { opacity: 0 }]
    case 'pop':
      return [{ transform: 'scale(1)' }, { transform: 'scale(0.96)', opacity: 0 }]
    case 'side':
      return [
        { transform: 'translateX(0)' },
        { transform: 'translateX(' + shiftX() * 0.3 + 'px)', opacity: 0 }
      ]
    default:
      return [
        { transform: 'translateY(0)' },
        { transform: 'translateY(' + shiftY() * 0.2 + 'px)', opacity: 0 }
      ]
  }
}

// Yigin degistiginde kalan kartlari yeni yerlerine yumusak tasi (FLIP).
function reflow(mutate) {
  const before = new Map()
  for (const card of stack.children) before.set(card, card.getBoundingClientRect().top)
  mutate()
  if (!layout.animation.enabled) return
  for (const card of stack.children) {
    if (!before.has(card) || card.dataset.leaving === '1') continue
    const delta = before.get(card) - card.getBoundingClientRect().top
    if (!delta) continue
    card.animate(
      [{ transform: 'translateY(' + delta + 'px)' }, { transform: 'translateY(0)' }],
      { duration: enterMs(), easing: easing() }
    )
  }
}

function applyLayout(next) {
  layout = { ...layout, ...next }
  if (layout.maxStack) maxStack = Math.max(1, layout.maxStack)
  const root = document.documentElement.style
  root.setProperty('--card-w', layout.cardW + 'px')
  root.setProperty('--gap', layout.gap + 'px')
  root.setProperty('--pad', layout.pad + 'px')
  root.setProperty('--travel', layout.travel + 'px')
  root.setProperty('--offset', (layout.offset || 0) + 'px')
  root.setProperty('--card-opacity', String(layout.opacity == null ? 1 : layout.opacity))
  stack.classList.toggle('up', layout.direction === 'up')
  stack.classList.toggle('down', layout.direction !== 'up')
  document.body.classList.toggle('light', layout.theme === 'light')
  // Dil degistiyse ekrandaki kartlarin ipuclari da guncellensin.
  if (layout.lang && layout.lang !== lang) {
    lang = layout.lang
    i18n.applyToDocument(document, lang)
  }
}

function cardHeight(record) {
  const ratio = record.height / record.width
  const raw = Math.round(layout.cardW * ratio)
  return Math.max(96, Math.min(layout.cardMaxH, raw))
}

/* ---------------- kart ---------------- */

function buildCard(record) {
  const card = document.createElement('div')
  card.className = 'card'
  card.dataset.id = record.id
  card.style.height = cardHeight(record) + 'px'
  card.draggable = true

  const img = document.createElement('img')
  img.src = record.thumb
  img.alt = record.fileName
  card.appendChild(img)

  const overlay = document.createElement('div')
  overlay.className = 'overlay'
  overlay.innerHTML =
    '<div class="scrim"></div>' +
    '<div class="grip" data-i18n-title="preview.move"><i></i></div>' +
    '<button class="select" data-i18n-title="preview.select" data-act="select" draggable="false">' + ICONS.select + '</button>' +
    '<button class="close" data-i18n-title="preview.close" data-act="close" draggable="false">' + ICONS.close + '</button>' +
    (layout.showToolbar
      ? '<div class="toolbar">' +
        ['edit', 'open', 'ocr', 'reveal', 'pin']
          .map(act => '<button data-act="' + act + '" data-i18n-title="preview.' + act + '" draggable="false">' + ICONS[act] + '</button>')
          .join('') +
        '</div>'
      : '')
  for (const el of overlay.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle)
  card.appendChild(overlay)

  const toast = document.createElement('div')
  toast.className = 'toast'
  card.appendChild(toast)

  if (layout.autoHideSeconds > 0) {
    const progress = document.createElement('div')
    progress.className = 'progress'
    progress.innerHTML = '<i></i>'
    card.appendChild(progress)
    card._timer = progress.firstElementChild.animate(
      [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }],
      { duration: layout.autoHideSeconds * 1000, easing: 'linear', fill: 'forwards' }
    )
    card._timer.onfinish = () => dismiss(card)
  }

  if (record.pinned) setPinned(card, true)

  const grip = overlay.querySelector('.grip')
  // Isaretci yakalamasi: pencere imlecin altindan kaydigi icin birakma olayi
  // baska bir hedefe dusebiliyordu; yakalama pointerup'in her halukarda buraya
  // gelmesini garantiler (bkz. endMove).
  grip.addEventListener('pointerdown', event => {
    if (event.button !== 0) return
    event.preventDefault()
    try { grip.setPointerCapture(event.pointerId) } catch { /* yakalama sart degil */ }
    if (card._timer) card._timer.pause()
    window.preview.moveStart()
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    grip.addEventListener(type, () => window.preview.moveEnd())
  }

  card.addEventListener('dragstart', event => {
    if (event.target.closest('button') || event.target.closest('.grip')) {
      event.preventDefault()
      return
    }
    // HTML5 surukleme yerine Electron'un yerel dosya suruklemesi devreye girer,
    // boylece WhatsApp / tarayici yukleme alanlari dosyayi dogrudan alir.
    event.preventDefault()
    // Secili kartlar varsa ve bu kart da seciliyse hepsi birlikte gider.
    const selected = [...stack.children].filter(other => other._selected)
    const group = card._selected && selected.length > 1 ? selected : [card]
    // Surukleme boyunca sayac duraklar; imlec karttan ayrildigi icin "hot"
    // durumu dusse bile geri baslamamali, yoksa kart elinizdeyken kaybolur.
    for (const item of group) {
      item._dragging = true
      if (item._timer) item._timer.pause()
    }
    window.preview.startDrag(group.map(item => item.dataset.id))
  })

  card.addEventListener('dblclick', () => run(card, record.id, 'open'))

  overlay.addEventListener('click', async event => {
    const button = event.target.closest('button')
    if (!button) return
    event.stopPropagation()
    const act = button.dataset.act
    if (act === 'close') return dismiss(card)
    if (act === 'select') {
      card._selected = !card._selected
      card.classList.toggle('selected', card._selected)
      publishHitboxes()
      return
    }
    if (act === 'pin') {
      setPinned(card, !card._pinned)
      window.preview.setPinned(record.id, card._pinned)
      showToast(card, t(card._pinned ? 'preview.pinned' : 'preview.unpinned'))
      return
    }
    run(card, record.id, act)
  })

  return card
}

function setPinned(card, pinned) {
  card._pinned = pinned
  const button = card.querySelector('[data-act="pin"]')
  if (button) button.classList.toggle('pinned', pinned)
  if (!card._timer) return
  if (pinned) card._timer.cancel()
  else card._timer.play()
}

async function run(card, id, action) {
  // "Farkli kaydet" sistem diyalogu acar; kullanici onunla ugrasirken imlec
  // karttan ayrildigi icin sayac islerdi ve kart elinizin altindan kaybolurdu.
  // Sayac: duzenleyici acikken baska bir islem bitince kart kapanmaya baslamasin.
  card._busy = (card._busy || 0) + 1
  if (card._timer) card._timer.pause()
  if (PENDING[action]) showToast(card, t(PENDING[action]), true)
  let result = null
  try {
    result = await window.preview.action(id, action)
  } finally {
    card._busy--
    if (card._timer && !card._busy && !card._pinned && !card.classList.contains('hot')) card._timer.play()
  }
  if (result && result.message) showToast(card, result.message)
}

function showToast(card, message, pending = false) {
  const toast = card.querySelector('.toast')
  if (!toast) return
  toast.textContent = ''
  toast.classList.toggle('pending', pending)
  if (!pending) toast.insertAdjacentHTML('afterbegin', ICONS.check)
  const label = document.createElement('span')
  label.textContent = message
  toast.appendChild(label)
  toast.classList.remove('show')
  void toast.offsetWidth // animasyonu yeniden baslat
  toast.classList.add('show')
}

function addCard(record) {
  const card = buildCard(record)
  reflow(() => stack.prepend(card))

  if (layout.animation.enabled) {
    card.animate(enterFrames(), { duration: enterMs(), easing: easing(), fill: 'backwards' })
  }

  trimStack(card)

  schedulePublish(enterMs() + 60)
}

// Yigin dolunca en eski sabitsiz kart gider. Pencere yalnizca maxStack kart
// sigdirdigi icin digerlerinin hepsi sabitliyse mecburen en eski sabitli gider.
function trimStack(added) {
  const cards = [...stack.children].filter(card => card.dataset.leaving !== '1')
  while (cards.length > maxStack) {
    const others = cards.filter(card => card !== added)
    const victim = others.filter(card => !card._pinned).pop() || others.pop()
    cards.splice(cards.indexOf(victim), 1)
    dismiss(victim, true)
  }
}

function dismiss(card, immediate = false) {
  if (!card || card.dataset.leaving === '1') return
  card.dataset.leaving = '1'
  if (card._timer) card._timer.cancel()

  const finish = () => {
    const id = card.dataset.id
    reflow(() => card.remove())
    window.preview.removed(id)
    schedulePublish(enterMs() + 60)
  }

  if (!layout.animation.enabled || immediate) return finish()

  const anim = card.animate(exitFrames(), {
    duration: exitMs(),
    easing: 'cubic-bezier(0.4, 0, 1, 1)',
    fill: 'forwards'
  })
  anim.onfinish = finish
  anim.oncancel = finish
}

/* ---------------- yakalama sesi ---------------- */

// Sentez shared/chime.js icinde; ayarlardaki "dinle" dugmesi de ayni sesi calar.
function playShutter() {
  const settings = layout.sound
  if (!settings || !settings.enabled) return
  if (typeof window.playChime === 'function') window.playChime(settings.volume)
}

/* ---------------- fare gecirgenligi ---------------- */

// Pencere normalde tiklamalari alta gecirir. Windows'ta
// setIgnoreMouseEvents(..., { forward: true }) mousemove olaylarini renderer'a
// iletmedigi icin isabet testini ana surec yapar; burada yalnizca kartlarin
// guncel dikdortgenleri bildirilir.
let publishFrame = null
let publishUntil = 0

function publishHitboxes() {
  const rects = []
  for (const card of stack.children) {
    if (card.dataset.leaving === '1') continue
    const box = card.getBoundingClientRect()
    if (box.width < 1 || box.height < 1) continue
    rects.push({ id: card.dataset.id, x: box.left, y: box.top, width: box.width, height: box.height })
  }
  window.preview.hitboxes(rects)
}

// Animasyon boyunca kartlar hareket ettigi icin kisa sure boyunca her karede
// yeniden bildir.
function schedulePublish(durationMs) {
  publishUntil = Math.max(publishUntil, performance.now() + durationMs)
  if (publishFrame) return
  const step = () => {
    publishHitboxes()
    if (performance.now() < publishUntil) {
      publishFrame = requestAnimationFrame(step)
    } else {
      publishFrame = null
    }
  }
  publishFrame = requestAnimationFrame(step)
}

/* ---------------- ana surecle koprü ---------------- */

window.preview.onLayout(payload => {
  applyLayout(payload)
  schedulePublish(80)
})


window.addEventListener('resize', () => schedulePublish(80))

window.preview.onAdd(payload => {
  applyLayout(payload.layout)
  addCard(payload.record)
  if (!payload.silent) playShutter()
})

// Duzenlenen goruntu ayni kartta yenilenir.
window.preview.onUpdate(record => {
  const card = stack.querySelector('[data-id="' + record.id + '"]')
  if (!card) return
  const img = card.querySelector('img')
  img.src = record.thumb
  img.alt = record.fileName
  reflow(() => { card.style.height = cardHeight(record) + 'px' })
  schedulePublish(enterMs() + 60)
})

window.preview.onClear(() => {
  for (const card of [...stack.children]) dismiss(card, true)
})

// Imlecin uzerinde oldugu kart: arac cubugunu goster ve sayaci duraklat.
window.preview.onHot(id => {
  for (const card of stack.children) {
    const hot = card.dataset.id === id
    card.classList.toggle('hot', hot)
    if (!card._timer || card._pinned || card._dragging || card._busy) continue
    if (hot) card._timer.pause()
    else card._timer.play()
  }
})

// Surukleme bittiginde otomatik gizleme sayaci kilitli kalmasin.
window.preview.onDragEnd(ids => {
  for (const id of Array.isArray(ids) ? ids : [ids]) {
    const card = stack.querySelector('[data-id="' + id + '"]')
    if (!card) continue
    card._dragging = false
    card._selected = false
    card.classList.remove('selected')
    if (card._timer && !card._pinned && !card._busy) card._timer.play()
  }
  schedulePublish(80)
})

// Tutamacla tasima biterken: dugme birakildiginda ya da pencere odagini
// kaybettiginde.
function endMove() {
  window.preview.moveEnd()
}

document.addEventListener('mouseup', endMove)
window.addEventListener('blur', endMove)

i18n.applyToDocument(document, lang)
window.preview.ready()
