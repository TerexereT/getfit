// Iconos de getFit. Node puro (zlib + CRC32), sin dependencias.
// Motivo: arco abierto de 270° (hueco abajo, como el medidor) en #a8f052
// y un punto lleno al centro, sobre #080a09. El motivo cabe en el 60 % central.
import { deflateSync, inflateSync } from 'node:zlib'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BG = [0x08, 0x0a, 0x09]
const FG = [0xa8, 0xf0, 0x52]
const GAP_START = (45 * Math.PI) / 180
const GAP_END = (135 * Math.PI) / 180

const crcTable = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  crcTable[n] = c >>> 0
}

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), 8 + data.length)
  return out
}

function metrics(size) {
  const outer = size * 0.28
  const stroke = size * 0.046
  return {
    radius: outer - stroke / 2,
    half: stroke / 2,
    dot: size * 0.045,
  }
}

function distToArc(dx, dy, radius) {
  const dist = Math.hypot(dx, dy)
  let ang = Math.atan2(dy, dx)
  if (ang < 0) ang += Math.PI * 2
  if (ang >= GAP_START && ang <= GAP_END) {
    const ax = radius * Math.cos(GAP_START)
    const ay = radius * Math.sin(GAP_START)
    const bx = radius * Math.cos(GAP_END)
    const by = radius * Math.sin(GAP_END)
    return Math.min(Math.hypot(dx - ax, dy - ay), Math.hypot(dx - bx, dy - by))
  }
  return Math.abs(dist - radius)
}

function coverage(sdf) {
  const t = 0.5 - sdf
  if (t <= 0) return 0
  if (t >= 1) return 1
  return t
}

function draw(size) {
  const { radius, half, dot } = metrics(size)
  const rgb = Buffer.alloc(size * size * 3)
  const cx = size / 2
  const cy = size / 2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      const sdf = Math.min(distToArc(dx, dy, radius) - half, Math.hypot(dx, dy) - dot)
      const t = coverage(sdf)
      const i = (y * size + x) * 3
      rgb[i] = Math.round(BG[0] + (FG[0] - BG[0]) * t)
      rgb[i + 1] = Math.round(BG[1] + (FG[1] - BG[1]) * t)
      rgb[i + 2] = Math.round(BG[2] + (FG[2] - BG[2]) * t)
    }
  }
  assertMotif(size, rgb, radius)
  return rgb
}

function assertMotif(size, rgb, radius) {
  const limit = size * 0.3
  const cx = size / 2
  const cy = size / 2
  let fg = 0
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 3
      if (rgb[i] === BG[0] && rgb[i + 1] === BG[1] && rgb[i + 2] === BG[2]) continue
      fg += 1
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      if (Math.hypot(dx, dy) > limit) {
        throw new Error(`motivo fuera del 60 % central en ${size}px (${x},${y})`)
      }
    }
  }
  if (fg === 0) throw new Error(`icono ${size}px sin motivo`)
  const top = pixel(rgb, size, Math.round(cx), Math.round(cy - radius))
  const bottom = pixel(rgb, size, Math.round(cx), Math.round(cy + radius))
  const center = pixel(rgb, size, Math.round(cx - 0.5), Math.round(cy - 0.5))
  if (top[0] !== FG[0] || top[1] !== FG[1] || top[2] !== FG[2]) {
    throw new Error(`el arco no pasa por arriba en ${size}px`)
  }
  if (bottom[0] !== BG[0] || bottom[1] !== BG[1] || bottom[2] !== BG[2]) {
    throw new Error(`el hueco inferior no está abierto en ${size}px`)
  }
  if (center[0] !== FG[0] || center[1] !== FG[1] || center[2] !== FG[2]) {
    throw new Error(`falta el punto central en ${size}px`)
  }
}

function pixel(rgb, size, x, y) {
  const i = (y * size + x) * 3
  return [rgb[i], rgb[i + 1], rgb[i + 2]]
}

function encodePng(size, rgb) {
  const stride = size * 3
  const raw = Buffer.alloc(size * (1 + stride))
  for (let y = 0; y < size; y++) {
    const dest = y * (1 + stride)
    raw[dest] = 0
    rgb.copy(raw, dest + 1, y * stride, y * stride + stride)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function verifyPng(path, size) {
  const buf = readFileSync(path)
  if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error(`firma ${path}`)
  let offset = 8
  let inflated = null
  let sawEnd = false
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset)
    const type = buf.toString('ascii', offset + 4, offset + 8)
    const start = offset + 4
    const end = offset + 8 + len
    const crc = buf.readUInt32BE(end)
    if (crc !== crc32(buf.subarray(start, end))) throw new Error(`crc ${type} ${path}`)
    if (type === 'IHDR') {
      if (buf.readUInt32BE(offset + 8) !== size || buf.readUInt32BE(offset + 12) !== size) {
        throw new Error(`tamaño ${path}`)
      }
      if (buf[offset + 16] !== 8 || buf[offset + 17] !== 2) throw new Error(`color ${path}`)
    }
    if (type === 'IDAT') inflated = inflateSync(buf.subarray(offset + 8, end))
    if (type === 'IEND') {
      sawEnd = true
      break
    }
    offset = end + 4
  }
  if (!sawEnd || !inflated) throw new Error(`png incompleto ${path}`)
  if (inflated.length !== size * (1 + size * 3)) throw new Error(`datos ${path}`)
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = join(root, 'icons')
mkdirSync(dir, { recursive: true })

if (crc32(Buffer.from('IEND')) !== 0xae426082) throw new Error('CRC32')

const files = [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['icon-maskable-512.png', 512],
  ['apple-touch-icon.png', 180],
]

for (const [name, size] of files) {
  const path = join(dir, name)
  writeFileSync(path, encodePng(size, draw(size)))
  verifyPng(path, size)
}
