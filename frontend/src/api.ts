import type { SavedSection, LiveQuestion } from './outline'
export type Job = { id: string; title: string; jd: string; revision: number }
export type Identity = { id: string; name: string }
export const statuses = { active: '进行中', hired: '已录用', rejected: '已淘汰' }
export type Summary = {
  id: string
  label: string
  revision: number
  job_id: string | null
  status: keyof typeof statuses
}
export type DirectoryEntry = Summary & {
  interview_id: string | null
  number: number | null
  phase: Interview['phase'] | null
}
export const phases = {
  draft: '准备中',
  prepared: '已准备',
  started: '面试中',
  completed: '已完成',
}
export type Profile = { label: string; jd: string; cv: string }
export type Interview = {
  id: string
  number: number
  author: string
  phase: 'draft' | 'prepared' | 'started' | 'completed'
  jd_snapshot: string | null
  started_by: string | null
  completed_by: string | null
  current_question_id: string | null
  questions: LiveQuestion[]
  sections: SavedSection[]
}
export type Candidate = Summary & Profile & { control_revision: number; interviews: Interview[] }
export type Receipt = { id: string; revision: number }

const storageKey = 'iniu.workspace.v1'
let workspace = ''

// The join page never calls connect() or reads the host's local storage.
export function setGuestToken(token: string) {
  workspace = token
}

export class RequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

export async function request<T>(
  path: string,
  body?: object,
  method = body ? 'POST' : 'GET',
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    signal,
    redirect: 'error',
    headers: {
      ...(workspace && { Authorization: 'Bearer ' + workspace }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    if (response.headers.has('X-INIU-Locked'))
      throw new RequestError(403, '访问已过期。请在新标签页打开首页并输入密码，再回到此处重试。')
    const messages: Record<number, string> = {
      401: '当前浏览器保存的工作区凭据已失效。',
      429: '请求过于频繁，请稍后重试。',
      404: '记录不存在或不属于此工作区。',
      409: '记录已更新。请先复制需要保留的内容，再重新打开候选人核对。',
      422: '请检查输入是否完整、长度是否超限。',
      413: '本次材料过长，请精简材料或手写问题。',
      502: '暂时无法生成可靠提纲，请稍后重试或手写问题。',
      503: '尚未配置模型，可以先手写问题。',
    }
    throw new RequestError(response.status, messages[response.status] ?? '请求失败，请稍后重试。')
  }
  return response.json()
}

export function message(error: unknown) {
  return error instanceof RequestError
    ? error.message
    : '连接失败。请检查网络与浏览器存储权限后重试。'
}

export function hasWorkspace() {
  return !!localStorage.getItem(storageKey)
}

export async function connect() {
  // Serialize first use across tabs so they don't silently create different workspaces.
  if (!window.isSecureContext) throw new RequestError(0, '请通过 HTTPS 或本机回环地址打开。')
  await navigator.locks.request(storageKey, async () => {
    let token = localStorage.getItem(storageKey)
    if (!token) {
      const created = await request<{ token: string }>('/workspaces', {})
      token = created.token
      localStorage.setItem(storageKey, token)
    }
    workspace = token
  })
  return request<Identity[]>('/interviewers')
}

export function resetInvalidWorkspace() {
  if (localStorage.getItem(storageKey) === workspace) localStorage.removeItem(storageKey)
  location.reload()
}

// Keep each POST's id across a lost response, including a multi-step creation.
export function creation() {
  let previous = '',
    id = ''
  return (path: string, values: object) => {
    const next = JSON.stringify([path, values])
    if (next !== previous) {
      id = crypto.randomUUID()
      previous = next
    }
    return request<Receipt>(path, { ...values, operation_id: id })
  }
}
