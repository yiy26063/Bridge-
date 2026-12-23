import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { User } from '../shared/api'
import { api, connectEvents } from './api'
import { Auth } from './Auth'
import { Board, OpenPractice } from './Board'
import { HomePage, NewPractice } from './Home'
import './style.css'

function useHash() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const on = () => setHash(location.hash)
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return hash.slice(2).split('/')
}

function App() {
  const [user, setUser] = useState<User | null | undefined>()
  const [page, id, n] = useHash()
  useEffect(() => {
    api<User>('GET', '/me').then(setUser, () => setUser(null))
    const out = () => setUser(null)
    window.addEventListener('signed-out', out)
    return () => window.removeEventListener('signed-out', out)
  }, [])
  const userId = user?.id
  useEffect(() => (userId ? connectEvents() : undefined), [userId])

  if (user === undefined) return null
  if (!user) return <Auth onDone={setUser} />
  if (page === 'new' && id) return <NewPractice friendId={Number(id)} />
  if (page === 'p' && id) return n ? <Board id={id} number={Number(n)} /> : <OpenPractice id={id} />
  return <HomePage user={user} />
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
