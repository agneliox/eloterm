// A QR code drawn as one SVG path, for addresses a phone scans: pairing a device and code sign-in (RFC 0005, RFC 0009).
// Colours come from --qr-ink and --qr-paper, dark on light in both themes.
import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(text, 'Byte')
    qr.make()
    const count = qr.getModuleCount()
    const quiet = 4 // the blank border scanners need
    let d = ''
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) if (qr.isDark(row, col)) d += `M${col + quiet} ${row + quiet}h1v1h-1z`
    }
    return { size: count + quiet * 2, path: d }
  }, [text])
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} data-text={text} shapeRendering="crispEdges">
      <rect width={size} height={size} />
      <path d={path} />
    </svg>
  )
}
