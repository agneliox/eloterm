// A QR code drawn with text characters, two rows of modules per line, for `eloterm share` and `eloterm pair`
// (RFC 0013). It is drawn black on a white background with a quiet border, so phones read it on dark and light
// terminals alike.
const qrcode = require('qrcode-generator')

function qrText(text) {
  const qr = qrcode(0, 'L')
  qr.addData(text)
  qr.make()
  const size = qr.getModuleCount()
  const quiet = 2
  const dark = (row, col) => row >= 0 && col >= 0 && row < size && col < size && qr.isDark(row, col)
  const lines = []
  for (let row = -quiet; row < size + quiet; row += 2) {
    let line = '\x1b[47;30m'
    for (let col = -quiet; col < size + quiet; col += 1) {
      const top = dark(row, col)
      const bottom = dark(row + 1, col)
      line += top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' '
    }
    lines.push(`${line}\x1b[0m`)
  }
  return lines.join('\n')
}

module.exports = { qrText }
