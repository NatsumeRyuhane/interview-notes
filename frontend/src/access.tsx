import { useEffect, useState, type ReactNode } from 'react'
import { LockKeyhole } from 'lucide-react'
import { message, request, RequestError } from './api'

export function Password() {
  return (
    <label className="access">
      <span>
        <LockKeyhole />
        访问密码
      </span>
      <input
        type="password"
        required
        name="password"
        autoComplete="current-password"
        placeholder="团队共享密码"
      />
    </label>
  )
}

export async function unlock(form: HTMLFormElement) {
  const input = form.elements.namedItem('password') as HTMLInputElement
  try {
    await request('/access', { password: input.value })
  } catch (e) {
    if (e instanceof RequestError && e.status === 403)
      throw new RequestError(403, '访问密码不正确，请重新输入。')
    throw e
  } finally {
    input.value = ''
  }
}

export function Access({ children }: { children: (locked: boolean) => ReactNode }) {
  const [locked, setLocked] = useState<boolean>()
  const [error, setError] = useState('')
  useEffect(() => {
    request<{ locked: boolean }>('/access')
      .then((result) => setLocked(result.locked))
      .catch((e) => setError(message(e)))
  }, [])
  if (locked !== undefined) return children(locked)
  return (
    <main>
      {error ? (
        <p role="alert">
          {error} <button onClick={() => location.reload()}>重试</button>
        </p>
      ) : (
        <p role="status">正在打开面试手记…</p>
      )}
    </main>
  )
}
