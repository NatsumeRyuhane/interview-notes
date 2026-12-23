import { useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  CircleCheck,
  FolderOpen,
  ListChecks,
  Minus,
  PencilLine,
  Radio,
  Plus,
  Search,
  UserRoundPlus,
  UsersRound,
} from 'lucide-react'
import { Password, unlock } from './access'
import {
  creation,
  hasWorkspace,
  message,
  statuses,
  phases,
  type DirectoryEntry,
  type Summary,
  type Identity,
  type Job,
} from './api'
import { Link, roster, recordPath, newCandidate, jobPath } from './routes'
import { JobPreview } from './jobs'

export function avatarText(name: string) {
  const parts = name.split('·')[0].trim().split(/\s+/)
  return Array.from(parts.at(-1) ?? '')[0] || '未'
}

type Lock = { lock: (busy: boolean) => void }
export function IdentityPicker({
  people,
  enter,
  lock,
  unlockWorkspace,
}: Lock & {
  people: Identity[]
  enter: (name: string) => Promise<void>
  unlockWorkspace?: () => Promise<Identity[] | undefined>
}) {
  const returning = unlockWorkspace && hasWorkspace()
  const [name, setName] = useState('')
  const [create] = useState(creation)
  const [error, setError] = useState('')
  async function join(form: HTMLFormElement) {
    lock(true)
    setError('')
    try {
      if (unlockWorkspace) {
        await unlock(form)
        const directory = await unlockWorkspace()
        if (!directory || returning || directory.some((p) => p.name === name.trim())) return
        lock(true)
      }
      await create('/interviewers', { name: name.trim() })
      await enter(name.trim())
    } catch (e) {
      setError(message(e))
    } finally {
      lock(false)
    }
  }
  const duplicate = people.some((p) => p.name === name.trim())
  return (
    <div className="panel identity sign-in">
      <div className="pad identity-form">
        <h1>{people.length ? '选择面试官' : '面试官登录'}</h1>
        {!!people.length && (
          <>
            <div className="grid identities">
              {people.map((p) => (
                <button key={p.id} onClick={() => void enter(p.name)}>
                  <span aria-hidden="true" className="avatar">
                    {avatarText(p.name)}
                  </span>
                  <span>{p.name}</span>
                  <ChevronRight />
                </button>
              ))}
            </div>
            <div className="divider" />
          </>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void join(e.currentTarget)
          }}
        >
          {!returning && (
            <label>
              <span>
                <UserRoundPlus />
                面试官署名
              </span>
              <input
                required
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="姓名或简称"
              />
            </label>
          )}
          {unlockWorkspace && (
            <>
              <Password />
              <small>团队共享记录，请使用虚构材料。</small>
            </>
          )}
          {duplicate && <p>署名已存在，请从上方选择。</p>}
          {error && (
            <p className="notice" role="alert">
              {error}
            </p>
          )}
          <div className="row actions">
            <button className="primary" disabled={(!returning && !name.trim()) || duplicate}>
              {returning ? '继续' : '进入工作区'}
              <ArrowRight />
            </button>
          </div>
        </form>
      </div>
      <aside className="invite-entry">
        <UsersRound aria-hidden="true" />
        <h2>有邀请码？</h2>
        <p>用自己的署名记录问答。</p>
        <a href="/join/" target="_blank" rel="noopener">
          加入面试 <ArrowUpRight aria-hidden="true" />
        </a>
      </aside>
    </div>
  )
}

const phaseIcons = {
  draft: PencilLine,
  prepared: ListChecks,
  started: Radio,
  completed: CircleCheck,
}

export const emptyFilters = { query: '', job: '', status: '' }
export function Home({
  filters,
  setFilters,
  list,
  jobs,
  go,
  open,
}: {
  filters: typeof emptyFilters
  setFilters: (filters: typeof emptyFilters) => void
  list: DirectoryEntry[]
  jobs: Job[]
  go: () => void
  open: (id: string, round?: string) => Promise<void>
}) {
  const [preview, setPreview] = useState<Job>()
  const directory = new Map(jobs.map((j) => [j.id, j]))
  const { query, job, status: stage } = filters
  const filtering = Boolean(job || query.trim() || stage)
  const shown = list.filter(
    (c) =>
      (!stage || c.status === stage) &&
      (!job || (c.job_id ?? 'unassigned') === job) &&
      (c.label + ' ' + (directory.get(c.job_id ?? '')?.title ?? ''))
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  function group(status: Summary['status']) {
    const rows = shown.filter((c) => c.status === status)
    const label = (
      <>
        {statuses[status]} <small>{rows.length}</small>
      </>
    )
    if (filtering && !rows.length) return null
    const contents = rows.map((c) => {
      const role = directory.get(c.job_id ?? '')
      const PhaseIcon = c.phase && phaseIcons[c.phase]
      const name = c.label.trim() || '未命名候选人'
      return (
        <div className="person" key={c.id}>
          <Link className="candidate-name" href={recordPath(c.id)} go={() => void open(c.id)}>
            <span aria-hidden="true" className="avatar">
              {avatarText(name)}
            </span>
            <span>{name}</span>
            <ChevronRight />
          </Link>
          {role ? (
            <Link className="role-link" href={jobPath(role.id)} go={() => setPreview(role)}>
              <span>{role.title}</span>
            </Link>
          ) : (
            <small>待关联岗位</small>
          )}
          {c.interview_id && c.phase && PhaseIcon ? (
            <Link
              className={'round-link ' + c.phase}
              href={recordPath(c.id, c.interview_id)}
              go={() => void open(c.id, c.interview_id!)}
            >
              <PhaseIcon aria-hidden="true" />
              <span>
                第 {c.number} 轮 · {phases[c.phase]}
              </span>
              <ChevronRight aria-hidden="true" />
            </Link>
          ) : (
            <small className="round-link">
              <Minus aria-hidden="true" />
              暂无面试
            </small>
          )}
        </div>
      )
    })
    const records = rows.length > 0 && (
      <nav aria-label={statuses[status] + '的候选人'}>
        <div className="directory-columns" aria-hidden="true">
          <span>姓名</span>
          <span>应聘岗位</span>
          <span>最近面试</span>
        </div>
        {contents}
      </nav>
    )
    return status === 'active' || filtering ? (
      <div className="panel roster">
        <h2>
          <UsersRound /> {label}
        </h2>
        {records || (
          <div className="empty">
            <FolderOpen />
            <strong>暂无{statuses[status]}的候选人</strong>
            {!list.length && <small>关联岗位后即可准备面试。</small>}
          </div>
        )}
      </div>
    ) : (
      <details className="panel archive">
        <summary>{label}</summary>
        {records || <p>暂无记录</p>}
      </details>
    )
  }
  return (
    <>
      <div className="row wrap directory-title">
        <h1>候选人</h1>
        <div className="flex">
          <Link className="primary" href={newCandidate} go={go}>
            <Plus />
            新建候选人
          </Link>
        </div>
      </div>
      <div className="filters">
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label="搜索候选人或岗位"
            placeholder="搜索候选人或岗位"
            value={query}
            onChange={(e) => setFilters({ ...filters, query: e.target.value })}
          />
        </label>
        <select
          aria-label="按岗位筛选"
          value={job}
          onChange={(e) => setFilters({ ...filters, job: e.target.value })}
        >
          <option value="">全部岗位</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title}
            </option>
          ))}
          {list.some((c) => !c.job_id) && <option value="unassigned">待关联岗位</option>}
        </select>
        <select
          aria-label="按招聘状态筛选"
          value={stage}
          onChange={(e) => setFilters({ ...filters, status: e.target.value })}
        >
          <option value="">全部状态</option>
          {Object.entries(statuses).map(([id, title]) => (
            <option value={id} key={id}>
              {title}
            </option>
          ))}
        </select>
        {(job || stage || query) && (
          <button className="link" onClick={() => setFilters(emptyFilters)}>
            清空筛选
          </button>
        )}
      </div>
      {preview && <JobPreview job={preview} close={() => setPreview(undefined)} />}
      <div className="directory-groups">
        {filtering && !shown.length && (
          <div className="panel empty">
            <FolderOpen />
            <strong>没有匹配的候选人</strong>
          </div>
        )}
        {group('active')}
        {group('hired')}
        {group('rejected')}
      </div>
    </>
  )
}

export function Back({ back }: { back: () => void }) {
  return (
    <Link className="link back" href={roster} go={back}>
      <ArrowLeft />
      候选人列表
    </Link>
  )
}
