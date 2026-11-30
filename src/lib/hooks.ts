import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { Me } from './types'

export type MeCtx = Me & { isOfficer: boolean; canApprove: boolean; isPresident: boolean; email: string }
export const MeContext = createContext<MeCtx | null>(null)
export const useMe = () => useContext(MeContext)!

/** 非同期でデータを読み、画面に戻ってきたときにも読み直す */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true })
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((t) => t + 1), [])
  useEffect(() => {
    let alive = true
    setState((s) => ({ ...s, loading: true }))
    fn().then(
      (data) => alive && setState({ data, loading: false }),
      (e: Error) => alive && setState((s) => ({ ...s, error: e.message, loading: false })),
    )
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && reload()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [reload])
  return { ...state, reload }
}
