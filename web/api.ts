import { useCallback, useEffect, useState } from 'react'

export async function api<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: object): Promise<T> {
  const res = await fetch('/api' + path, {
    method,
    headers: body && { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  }).catch(() => {
    throw new Error('連不上伺服器，請檢查網路')
  })
  const data = await res.json().catch(() => ({}))
  if (res.status === 401 && path !== '/me' && path !== '/login') window.dispatchEvent(new Event('signed-out'))
  if (!res.ok) throw new Error(data.error ?? '發生錯誤，請再試一次')
  return data
}

/** 登入後開一條事件連線，有變動或重新連上時通知所有畫面重讀 */
export function connectEvents() {
  const refresh = () => window.dispatchEvent(new Event('refresh'))
  const onVisible = () => document.visibilityState === 'visible' && refresh()
  let source: EventSource
  let retry: ReturnType<typeof setTimeout>
  const open = () => {
    source = new EventSource('/api/events')
    source.onopen = refresh
    source.onmessage = refresh
    source.onerror = () => {
      if (source.readyState !== EventSource.CLOSED) return
      retry = setTimeout(open, 3000)
      refresh()
    }
  }
  open()
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    clearTimeout(retry)
    source.close()
    document.removeEventListener('visibilitychange', onVisible)
  }
}

/** 讀取資料並隨事件更新，換網址時先清空，較舊的回應不會蓋掉較新的 */
export function useLive<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T; error?: string }>({ path })
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((t) => t + 1), [])
  useEffect(() => {
    window.addEventListener('refresh', reload)
    return () => window.removeEventListener('refresh', reload)
  }, [reload])
  useEffect(() => {
    let current = true
    api<T>('GET', path).then(
      (data) => current && setState({ path, data }),
      (e: Error) => current && setState((s) => ({ path, data: s.path === path ? s.data : undefined, error: e.message })),
    )
    return () => {
      current = false
    }
  }, [path, tick])
  const fresh = state.path === path
  return { data: fresh ? state.data : undefined, error: fresh ? state.error : undefined, reload }
}
