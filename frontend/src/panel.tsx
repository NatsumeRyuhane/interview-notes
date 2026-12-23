import { useEffect, useRef, useState } from 'react'
import { type Candidate, message, request, RequestError, setGuestToken } from './api'
import { Password, unlock } from './access'
import { Live } from './live'

type Session = { author: string; token: string }
const key = 'iniu.panel.v1'

export function Join({ locked }: { locked: boolean }) {
  const [needsPassword, setNeedsPassword] = useState(locked)
  const resumeOnly = needsPassword && !!sessionStorage.getItem(key)
  const [code, setCode] = useState('')
  const [author, setAuthor] = useState('')
  const [candidate, setCandidate] = useState<Candidate>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const leaveRound = useRef<() => Promise<boolean>>(undefined)

  async function enter(form?: HTMLFormElement) {
    setBusy(true)
    setError('')
    try {
      if (!window.isSecureContext) throw new RequestError(0, '请使用 HTTPS 地址或本机回环地址。')
      if (needsPassword) {
        if (!form) return
        await unlock(form)
        setNeedsPassword(false)
      }
      const previous = sessionStorage.getItem(key)
      if (!form && !previous) return
      const session: Session = previous
        ? JSON.parse(previous)
        : await request<Session>('/join', { code: code.trim().toLowerCase(), author })
      sessionStorage.setItem(key, JSON.stringify(session))
      setGuestToken(session.token)
      setCode('')
      setAuthor(session.author)
      setCandidate(await request<Candidate>('/panel'))
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) {
        sessionStorage.removeItem(key)
        setGuestToken('')
        setError('邀请码或访问权限已失效，请向主持人索取新码。')
      } else if (e instanceof RequestError && e.status === 409)
        setError('这个署名已有人使用，请换一个署名。')
      else setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void enter()
  }, [])
  async function exit() {
    sessionStorage.removeItem(key)
    setGuestToken('')
    setCandidate(undefined)
    setAuthor('')
  }
  return (
    <main>
      {candidate ? (
        <Live
          guest
          candidate={candidate}
          round={candidate.interviews[0]}
          author={author}
          open={exit}
          leaveRound={leaveRound}
        />
      ) : (
        <form
          className="panel identity pad"
          onSubmit={(e) => {
            e.preventDefault()
            void enter(e.currentTarget)
          }}
        >
          <h1>加入面试</h1>
          <p>笔记对同场面试官可见，可用于追问和下轮准备。</p>
          {!resumeOnly && (
            <>
              <label>
                一次性邀请码
                <input
                  required
                  autoComplete="off"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
              <label>
                本场署名
                <input
                  required
                  maxLength={40}
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                />
              </label>
            </>
          )}
          {needsPassword && <Password />}
          {error && (
            <p className="notice" role="alert">
              {error}
            </p>
          )}
          <div className="row actions">
            <a href="/">返回工作区</a>
            <button className="primary" disabled={busy}>
              加入面试
            </button>
          </div>
        </form>
      )}
    </main>
  )
}
