import { useCallback, useEffect, useState } from 'react'
import type { RemoteAgent } from '../types'

export type Request = <T = unknown>(message: Record<string, unknown>) => Promise<T>
export type Listing = { enabled: boolean; closed?: boolean; agents: RemoteAgent[] }

// Keeps the list fresh: the computer says when something changed, and the list is asked for again.
export function useAgents(request: Request | null, onEvent: ((cb: (e: Record<string, unknown>) => void) => () => void) | null) {
  const [listing, setListing] = useState<Listing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const refresh = useCallback(() => {
    if (!request) return
    request<Listing>({ t: 'control:list' }).then((l) => { setListing(l); setError(null) }).catch((e: Error) => setError(e.message))
  }, [request])
  useEffect(() => {
    if (!request || !onEvent) return
    void Promise.resolve().then(refresh)
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = onEvent((e) => {
      if (e.t !== 'control:changed') return
      clearTimeout(timer)
      timer = setTimeout(refresh, 150) // steps come in bursts
    })
    return () => { off(); clearTimeout(timer); setListing(null); setError(null) }
  }, [request, onEvent, refresh])
  return { listing, error, refresh }
}
