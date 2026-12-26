// Reads a .vsix file, which is a zip archive (RFC 0011). Only what extension packages use: stored and deflated entries,
// no encryption, no multi-part archives. Every name is checked so nothing is written outside the target folder.
const zlib = require('node:zlib')

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50
const MAX_ENTRY = 256 * 1024 * 1024 // a single file bigger than this is not an extension package
const MAX_TOTAL = 1024 * 1024 * 1024

function findEnd(buffer) {
  const stop = Math.max(0, buffer.length - 22 - 0xffff)
  for (let i = buffer.length - 22; i >= stop; i -= 1) if (buffer.readUInt32LE(i) === EOCD) return i
  throw new Error('This file is not a zip archive (an extension package is a .vsix zip file).')
}

// A safe relative name: forward slashes, no absolute paths, no `..`, no drive letters.
function safeName(name) {
  const clean = name.replace(/\\/g, '/')
  if (clean.startsWith('/') || /^[A-Za-z]:/.test(clean) || clean.split('/').some((part) => part === '..')) {
    throw new Error(`The package has an unsafe file name: ${name}`)
  }
  return clean
}

// Lists the entries: [{ name, size, read() }]; read() returns the file's bytes.
function entries(buffer) {
  const end = findEnd(buffer)
  const count = buffer.readUInt16LE(end + 10)
  let offset = buffer.readUInt32LE(end + 16)
  const list = []
  let total = 0
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(offset) !== CENTRAL) throw new Error('The package is damaged (central directory).')
    const flags = buffer.readUInt16LE(offset + 8)
    const method = buffer.readUInt16LE(offset + 10)
    const compressed = buffer.readUInt32LE(offset + 20)
    const size = buffer.readUInt32LE(offset + 24)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const local = buffer.readUInt32LE(offset + 42)
    const name = buffer.toString(flags & 0x800 ? 'utf8' : 'latin1', offset + 46, offset + 46 + nameLength)
    offset += 46 + nameLength + extraLength + commentLength
    if (flags & 0x1) throw new Error('Encrypted packages are not supported.')
    if (size > MAX_ENTRY || (total += size) > MAX_TOTAL) throw new Error('The package is too large.')
    if (name.endsWith('/')) continue
    list.push({
      name: safeName(name),
      size,
      read() {
        if (buffer.readUInt32LE(local) !== LOCAL) throw new Error('The package is damaged (local header).')
        const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
        const raw = buffer.subarray(start, start + compressed)
        if (method === 0) return Buffer.from(raw)
        if (method === 8) return zlib.inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) })
        throw new Error(`The package uses a compression Eloterm cannot read (method ${method}).`)
      },
    })
  }
  return list
}

// Writes a small zip, deflated: for tests and sample packages.
function createZip(files) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content)
    const packed = zlib.deflateRawSync(data)
    const nameBytes = Buffer.from(name, 'utf8')
    const crc = zlib.crc32(data) >>> 0
    const local = Buffer.alloc(30)
    local.writeUInt32LE(LOCAL, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(CENTRAL, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(packed.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, nameBytes, packed)
    centrals.push(central, nameBytes)
    offset += 30 + nameBytes.length + packed.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(EOCD, 0)
  end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

module.exports = { entries, createZip, safeName }
