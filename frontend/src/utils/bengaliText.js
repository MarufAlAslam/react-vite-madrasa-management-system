import '@fontsource/noto-sans-bengali/bengali-400.css'

// jsPDF cannot shape Bengali (conjuncts, reordered vowel signs), so Bengali text is drawn on a canvas with
// the browser's text engine and placed into the PDF as an image. Sizes are in unscaled card millimetres.
const FONT_FAMILY = "'Noto Sans Bengali'"
const PX_PER_MM = 14
const FONT_PX = ((8 * 25.4) / 72) * PX_PER_MM // 8 pt, the size of the other table text
const BASELINE_PX = FONT_PX * 1.1
const IMAGE_HEIGHT_PX = FONT_PX * 1.9

let canvas = null
const imageCache = new Map()

function getContext() {
  if (!canvas) canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  ctx.font = `${FONT_PX}px ${FONT_FAMILY}`
  return ctx
}

// Call before measuring or drawing so the font is ready (otherwise the canvas silently uses a fallback font).
export async function loadBengaliFont() {
  try {
    await document.fonts.load(`${FONT_PX}px ${FONT_FAMILY}`, 'বাংলা')
  } catch {
    // fall back to whatever Bengali font the system has
  }
}

export function wrapBengali(text, maxWidthMm) {
  const ctx = getContext()
  const lines = []
  let current = ''

  String(text)
    .split(/\s+/)
    .filter(Boolean)
    .forEach((word) => {
      const candidate = current ? `${current} ${word}` : word
      if (!current || ctx.measureText(candidate).width / PX_PER_MM <= maxWidthMm) {
        current = candidate
      } else {
        lines.push(current)
        current = word
      }
    })

  if (current) lines.push(current)
  return lines.length > 0 ? lines : ['']
}

// One line of text as a PNG, plus where its baseline sits so it can be aligned with neighbouring PDF text.
export function renderBengaliLine(text, [r, g, b]) {
  const key = `${r},${g},${b}|${text}`
  if (imageCache.has(key)) return imageCache.get(key)

  const ctx = getContext()
  const widthPx = Math.ceil(ctx.measureText(text).width) + 2

  canvas.width = widthPx
  canvas.height = Math.ceil(IMAGE_HEIGHT_PX)
  const drawCtx = getContext() // resizing the canvas resets its state
  drawCtx.fillStyle = `rgb(${r}, ${g}, ${b})`
  drawCtx.textBaseline = 'alphabetic'
  drawCtx.fillText(text, 1, BASELINE_PX)

  const image = {
    key,
    dataUrl: canvas.toDataURL('image/png'),
    widthMm: widthPx / PX_PER_MM,
    heightMm: canvas.height / PX_PER_MM,
    baselineMm: BASELINE_PX / PX_PER_MM,
  }
  imageCache.set(key, image)
  return image
}

const rotatedCache = new Map()

// The same line turned 90° counter-clockwise (reads bottom to top), for vertical table headings.
export function renderBengaliLineRotated(text, color) {
  const key = `rot|${color.join(',')}|${text}`
  if (rotatedCache.has(key)) return rotatedCache.get(key)

  const measure = getContext()
  const widthPx = Math.ceil(measure.measureText(text).width) + 2
  const rotated = document.createElement('canvas')
  rotated.width = Math.ceil(IMAGE_HEIGHT_PX)
  rotated.height = widthPx
  const ctx = rotated.getContext('2d')
  ctx.font = `${FONT_PX}px ${FONT_FAMILY}`
  ctx.fillStyle = `rgb(${color[0]}, ${color[1]}, ${color[2]})`
  ctx.textBaseline = 'alphabetic'
  ctx.translate(0, widthPx)
  ctx.rotate(-Math.PI / 2)
  ctx.fillText(text, 1, BASELINE_PX)

  const image = { key, dataUrl: rotated.toDataURL('image/png'), widthMm: rotated.width / PX_PER_MM, heightMm: widthPx / PX_PER_MM }
  rotatedCache.set(key, image)
  return image
}
