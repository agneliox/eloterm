// The timeline of a recording (RFC 0015): long waits are shortened, so an hour of work plays in minutes, and each command
// has the moment just before its output.
import type { Cast } from './types'

export const LONGEST_WAIT = 2 // seconds

export type Timeline = {
  times: number[] // when each event plays, in seconds
  length: number
  commands: { index: number; at: number; label: string; exitCode: number | null }[]
}

export function timeline(cast: Cast): Timeline {
  const times: number[] = []
  const commands: Timeline['commands'] = []
  let now = 0
  let before = 0
  cast.events.forEach(([at, kind, data], index) => {
    now += Math.min(Math.max(0, at - before), LONGEST_WAIT)
    before = Math.max(before, at)
    times.push(now)
    if (kind === 'm') commands.push({ index, at: now, label: data, exitCode: null })
    else if (kind === 'x' && commands.length) commands[commands.length - 1].exitCode = data === '' ? null : Number(data)
  })
  return { times, length: now, commands }
}

// The first event that has not played yet at a moment.
export function indexAt(times: number[], moment: number): number {
  let low = 0
  let high = times.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (times[middle] <= moment) low = middle + 1
    else high = middle
  }
  return low
}

export function clock(seconds: number): string {
  const s = Math.floor(seconds)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
