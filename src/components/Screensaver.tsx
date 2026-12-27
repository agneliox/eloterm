// The screensaver (RFC 0004): shown after a time without typing or using the mouse, over the whole window. It is not a
// lock: any key or click goes back to the sessions, which keep running in the host the whole time. Colours come from
// the theme's colour names, so each theme brings its own rain, stars or clock. With Reduce Motion on, the rain and
// the stars are drawn once and stay still, and the clock stops drifting.
import { useEffect, useRef, useState } from 'react'
import type { ScreensaverKind } from '../types'

type Props = { kind: Exclude<ScreensaverKind, 'off'>; sessions: number }

const GLYPHS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝ0123456789'
const glyph = () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)]

function useReducedMotion() {
  const query = '(prefers-reduced-motion: reduce)'
  const [reduced, setReduced] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const list = window.matchMedia(query)
    const onChange = () => setReduced(list.matches)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [])
  return reduced
}

type Colours = { background: string; accent: string; text: string }

function colours(element: HTMLElement): Colours {
  const style = getComputedStyle(element)
  const read = (name: string) => style.getPropertyValue(name).trim()
  return { background: read('--terminal'), accent: read('--accent'), text: read('--text') }
}

// Columns of falling glyphs, each with a bright head and a trail that fades into the background.
function drawRain(canvas: HTMLCanvasElement, c: Colours, still: boolean) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return () => {}
  const size = 18
  const width = canvas.width / devicePixelRatio
  const height = canvas.height / devicePixelRatio
  ctx.scale(devicePixelRatio, devicePixelRatio)
  ctx.font = `${size}px "IBM Plex Mono", monospace`
  ctx.textAlign = 'center'
  ctx.fillStyle = c.background
  ctx.fillRect(0, 0, width, height)
  const columns = Math.ceil(width / size)
  const rows = Math.ceil(height / size)
  if (still) {
    for (let i = 0; i < columns; i++) {
      const length = 4 + Math.floor(Math.random() * rows * 0.6)
      const end = Math.floor(Math.random() * (rows + length))
      for (let k = 0; k < length; k++) {
        ctx.globalAlpha = (k + 1) / length
        ctx.fillStyle = k === length - 1 ? c.text : c.accent
        ctx.fillText(glyph(), i * size + size / 2, (end - length + k) * size)
      }
    }
    ctx.globalAlpha = 1
    return () => {}
  }
  const drops = Array.from({ length: columns }, () => -Math.floor(Math.random() * rows))
  let last = 0
  let frame = requestAnimationFrame(function step(time) {
    frame = requestAnimationFrame(step)
    if (time - last < 55) return
    last = time
    ctx.globalAlpha = 0.12
    ctx.fillStyle = c.background
    ctx.fillRect(0, 0, width, height)
    ctx.globalAlpha = 1
    for (let i = 0; i < columns; i++) {
      const x = i * size + size / 2
      const y = drops[i] * size
      ctx.fillStyle = c.accent
      ctx.fillText(glyph(), x, y - size)
      ctx.fillStyle = c.text
      ctx.fillText(glyph(), x, y)
      drops[i] = y > height && Math.random() > 0.97 ? 0 : drops[i] + 1
    }
  })
  return () => cancelAnimationFrame(frame)
}

// Stars that stream out from the middle of the screen.
function drawStars(canvas: HTMLCanvasElement, c: Colours, still: boolean) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return () => {}
  const width = canvas.width / devicePixelRatio
  const height = canvas.height / devicePixelRatio
  ctx.scale(devicePixelRatio, devicePixelRatio)
  const cx = width / 2
  const cy = height / 2
  const reach = Math.max(width, height) * 0.5
  const star = () => ({ x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: 0.1 + Math.random() * 0.9 })
  const stars = Array.from({ length: 320 }, star)
  const project = (s: { x: number; y: number; z: number }) => [cx + (s.x / s.z) * reach * 0.25, cy + (s.y / s.z) * reach * 0.25]
  ctx.fillStyle = c.background
  ctx.fillRect(0, 0, width, height)
  if (still) {
    ctx.fillStyle = c.text
    for (const s of stars) {
      const [x, y] = project(s)
      const r = (1 - s.z) * 1.6 + 0.3
      ctx.globalAlpha = 1 - s.z * 0.6
      ctx.fillRect(x, y, r, r)
    }
    ctx.globalAlpha = 1
    return () => {}
  }
  let last = performance.now()
  let frame = requestAnimationFrame(function step(time) {
    frame = requestAnimationFrame(step)
    const dt = Math.min(0.05, (time - last) / 1000)
    last = time
    ctx.globalAlpha = 0.35
    ctx.fillStyle = c.background
    ctx.fillRect(0, 0, width, height)
    ctx.globalAlpha = 1
    ctx.strokeStyle = c.text
    for (const s of stars) {
      const [x0, y0] = project(s)
      s.z -= dt * 0.28
      if (s.z <= 0.04) {
        Object.assign(s, star(), { z: 1 })
        continue
      }
      const [x1, y1] = project(s)
      if (x1 < 0 || x1 > width || y1 < 0 || y1 > height) {
        Object.assign(s, star(), { z: 1 })
        continue
      }
      ctx.lineWidth = (1 - s.z) * 2.2 + 0.4
      ctx.globalAlpha = Math.min(1, (1 - s.z) * 1.4)
      ctx.beginPath()
      ctx.moveTo(x0, y0)
      ctx.lineTo(x1, y1)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  })
  return () => cancelAnimationFrame(frame)
}

// A large clock that moves to a new place every 20 seconds, so no part of the screen shows the same thing for long.
function Clock({ still }: { still: boolean }) {
  const [now, setNow] = useState(() => new Date())
  const [spot, setSpot] = useState({ x: 0, y: 0 })
  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(tick)
  }, [])
  useEffect(() => {
    if (still) return
    const move = setInterval(() => setSpot({ x: Math.random() * 60 - 30, y: Math.random() * 50 - 25 }), 20000)
    return () => clearInterval(move)
  }, [still])
  // hours and minutes large, then seconds, then AM or PM where the person's locale uses them
  const parts = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(now)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  const time = `${part('hour')}:${part('minute')}`
  const seconds = part('second')
  const period = part('dayPeriod')
  const date = now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <div className="screensaver-clock" style={{ transform: `translate(${spot.x}vw, ${spot.y}vh)` }}>
      <time dateTime={now.toISOString()}>
        <span className="screensaver-time">{time}</span>
        <span className="screensaver-seconds">{seconds}</span>
        {period && <span className="screensaver-seconds">{period}</span>}
      </time>
      <span className="screensaver-date">{date}</span>
    </div>
  )
}

export function Screensaver({ kind, sessions }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const still = useReducedMotion()

  useEffect(() => {
    root.current?.focus()
  }, [])

  useEffect(() => {
    const element = canvas.current
    if (!element || !root.current || kind === 'clock') return
    const c = colours(root.current)
    let stop = () => {}
    const start = () => {
      stop()
      element.width = Math.round(window.innerWidth * devicePixelRatio)
      element.height = Math.round(window.innerHeight * devicePixelRatio)
      stop = (kind === 'rain' ? drawRain : drawStars)(element, c, still)
    }
    start()
    window.addEventListener('resize', start)
    return () => {
      window.removeEventListener('resize', start)
      stop()
    }
  }, [kind, still])

  const running = sessions === 1 ? '1 session running' : `${sessions} sessions running`
  return (
    <div className="screensaver" ref={root} role="dialog" aria-modal="true" aria-label="Screensaver" tabIndex={-1}>
      {kind === 'clock' ? <Clock still={still} /> : <canvas ref={canvas} aria-hidden="true" />}
      <p className="screensaver-caption">Eloterm · {running} · press any key to return</p>
    </div>
  )
}
