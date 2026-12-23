import { useRef, useState } from 'react'
import { UsersRound, X } from 'lucide-react'
import { message, request } from './api'

export function Invite({ path }: { path: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState('')
  const address = location.origin + '/join/'
  async function change(revoke = false) {
    if (revoke && !confirm('已加入的同事将无法继续保存，未使用的邀请码也会失效。确认撤销？')) return
    setBusy(true)
    setInfo('')
    try {
      if (revoke) {
        await request(path + '/invitations', undefined, 'DELETE')
        setCode('')
        setInfo('已撤销本轮全部邀请和访问权限。')
      } else {
        const result = await request<{ code: string }>(path + '/invitations', {})
        setCode(result.code)
      }
    } catch (e) {
      setInfo(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button className="link" onClick={() => dialog.current?.showModal()}>
        <UsersRound /> 邀请同事
      </button>
      <dialog ref={dialog} aria-label="邀请同场记录">
        <div className="row">
          <h2>邀请同场记录</h2>
          <button className="lite" aria-label="关闭" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </div>
        <p>同事可看本轮问题和手记，只能编辑自己的笔记。访问最长 4 小时，结束面试即失效。</p>
        <label>
          加入地址
          <input readOnly value={address} onFocus={(e) => e.target.select()} />
        </label>
        {location.protocol !== 'https:' && (
          <p className="notice">此地址仅限本机。跨设备请使用同一服务的受控 HTTPS 地址。</p>
        )}
        <p>每人单独生成一个码，私下发送，10 分钟内可用一次。</p>
        {code && (
          <label>
            一次性邀请码
            <input readOnly value={code} onFocus={(e) => e.target.select()} />
          </label>
        )}
        {info && <p role="status">{info}</p>}
        <div className="row wrap actions">
          <button className="link" disabled={busy} onClick={() => change(true)}>
            撤销全部邀请
          </button>
          <button className="primary" disabled={busy} onClick={() => change()}>
            {code ? '再邀请一位' : '生成邀请码'}
          </button>
        </div>
      </dialog>
    </>
  )
}
