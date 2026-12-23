import { Access } from './access'
import { Join } from './panel'
import { Link, roster, recordPath, jobsPath, newCandidate, route } from './routes'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  PanelLeftClose,
  PanelLeftOpen,
  FileText,
  UsersRound,
  BriefcaseBusiness,
  BookOpen,
  CircleHelp,
  UserRound,
  X,
} from 'lucide-react'
import {
  connect,
  type Job,
  type Identity,
  message,
  request,
  RequestError,
  resetInvalidWorkspace,
  type Candidate,
  type DirectoryEntry,
} from './api'
import { ProfileForm, RecordView } from './records'
import { Jobs } from './jobs'
import { IdentityPicker, Home, Back, emptyFilters } from './directory'
import './style.css'
import './desktop.css'
import './workspace.css'

function Help() {
  const dialog = useRef<HTMLDialogElement>(null)
  return (
    <>
      <button className="link" title="使用说明" onClick={() => dialog.current?.showModal()}>
        <CircleHelp />
        使用说明
      </button>
      <dialog ref={dialog} aria-label="使用说明">
        <div className="row">
          <h2>使用说明</h2>
          <button aria-label="关闭" className="lite" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </div>
        <p>
          先选面试官署名，再从候选人列表打开记录。新建候选人时可复用岗位，简历和岗位说明可以稍后补充。
        </p>
        <p>
          保存一道问题后即可开始。每题随手记，非空笔记自动计为已问。整条手记可能用于本轮追问和后续准备，请保留问号与限定词。
        </p>
        <p>
          点「生成追问」才会请求建议。先选再采用，也可直接手写。浏览不改变共享现场题，「同步现场」可跟上同场同事。
        </p>
        <p>未发送的草稿仅在本页保留。结束后本轮只读。署名由工作区成员自行选择。</p>
        <p>本浏览器保存工作区凭据。共享工作区内，成员可查看和编辑同一批候选人及面试记录。</p>
      </dialog>
    </>
  )
}

function App({ locked }: { locked: boolean }) {
  const [needsPassword, setNeedsPassword] = useState(locked)
  const [compact, setCompact] = useState(() => window.innerWidth < 1336)
  const [recent, setRecent] = useState<
    { id: string; label: string; round?: string; number?: number }[]
  >([])
  const [list, setList] = useState<DirectoryEntry[]>([])
  const [candidate, setCandidate] = useState<Candidate>()
  const [people, setPeople] = useState<Identity[]>([])
  const [author, setAuthor] = useState('')
  const [jobs, setJobs] = useState<Job[]>([])
  const [filters, setFilters] = useState(emptyFilters)
  const [page, setPage] = useState<'home' | 'jobs' | 'new' | 'record'>('home')
  const [busy, setBusy] = useState(true)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<unknown>()
  const [roundId, setRound] = useState('')
  const [focus, setFocus] = useState<string>()
  const leaveRound = useRef<() => Promise<boolean>>(undefined)
  const [dialogKey, resetView] = useState(0)

  const position = useRef<number>(history.state?.position ?? 0)
  const currentPath = () => location.pathname + location.search
  const selected = 'iniu.interviewer.v1'
  async function start() {
    setBusy(true)
    setError(undefined)
    try {
      const directory = await connect()
      setPeople(directory)
      setNeedsPassword(false)
      // A fresh tab with multiple possible authors must not silently attribute notes.
      if (location.pathname !== '/' && !needsPassword) {
        const previous = directory.find((p) => p.name === sessionStorage.getItem(selected))
        const active = previous ?? (directory.length === 1 ? directory[0] : undefined)
        if (active) await enter(active.name)
      }
      setReady(true)
      return directory
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    history.replaceState({ position: position.current }, '')
    if (locked) {
      setReady(true)
      setBusy(false)
    } else void start()
  }, [])

  function push(path: string) {
    if (path === currentPath()) return
    if (page !== 'new') {
      position.current++
      history.pushState({ position: position.current }, '', path)
    } else history.replaceState({ position: position.current }, '', path)
  }

  async function selectIdentity() {
    sessionStorage.removeItem(selected)
    setRecent([])
    setFilters(emptyFilters)
    setAuthor('')
    setPage('home')
    setCandidate(undefined)
    await start()
  }

  async function navigate(path: string, name = author, focus?: string, pop?: number) {
    const destination = route(path)
    setBusy(true)
    setError(undefined)
    try {
      if (destination?.page === 'record') {
        const record = await request<Candidate>('/candidates/' + destination.id)
        if (destination.round && !record.interviews.some((r) => r.id === destination.round))
          throw new RequestError(404, '当前候选人没有这一轮面试。')
        if (record.job_id && !jobs.some((j) => j.id === record.job_id))
          setJobs(await request<Job[]>('/jobs'))
        const { id, label } = record
        const round = record.interviews.find((r) => r.id === destination.round)
        setRecent((items) =>
          [
            { id, label, round: round?.id, number: round?.number },
            ...items.filter((item) => item.id !== id),
          ].slice(0, 6),
        )
        setCandidate(record)
        setRound(destination.round ?? '')
        setFocus(focus)
      } else {
        if (!destination) throw new RequestError(404, '无法打开此链接。')
        const [items, directory] = await Promise.all([
          request<DirectoryEntry[]>('/candidates'),
          request<Job[]>('/jobs'),
        ])
        setList(items)
        setJobs(directory)
        setCandidate(undefined)
      }
      sessionStorage.setItem(selected, name)
      if (pop === undefined) push(path)
      else position.current = pop
      setAuthor(name)
      setPage(destination.page)
      resetView((k) => k + 1)
      window.scrollTo(0, 0)
    } catch (e) {
      setError(e)
      if (pop !== undefined) history.go(position.current - pop)
    } finally {
      setBusy(false)
    }
  }

  const enter = (name: string) => navigate(location.pathname === '/' ? roster : currentPath(), name)
  const home = () => navigate(roster)
  const open = (id: string, round?: string, target?: string) =>
    navigate(recordPath(id, round), author, target)

  async function leave() {
    if (busy) return false
    if (!leaveRound.current) return true
    setBusy(true)
    try {
      return await leaveRound.current()
    } finally {
      setBusy(false)
    }
  }
  const onHistory = useEffectEvent(async (event: PopStateEvent) => {
    const next = event.state?.position
    if (typeof next !== 'number' || next === position.current) return
    if (!(await leave())) {
      history.go(position.current - next)
      return
    }
    if (location.pathname === '/' || !author) {
      position.current = next
      await selectIdentity()
    } else await navigate(currentPath(), author, undefined, next)
  })
  useEffect(() => {
    const listener = (e: PopStateEvent) => void onHistory(e)
    window.addEventListener('popstate', listener)
    return () => window.removeEventListener('popstate', listener)
  }, [])
  useEffect(() => {
    const title = !author
      ? '面试官登录'
      : page === 'jobs'
        ? '岗位库'
        : page === 'new'
          ? '新建候选人'
          : candidate
            ? candidate.label + (roundId ? ' · 面试记录' : '')
            : '候选人'
    document.title = title + ' · 面试手记'
  }, [author, page, candidate, roundId])
  const actions = {
    open,
    author,
    jobs,
    lock: setBusy,
    onSaved: (job: Job) =>
      setJobs((current) =>
        current.some((j) => j.id === job.id)
          ? current.map((j) => (j.id === job.id ? job : j))
          : [job, ...current],
      ),
  }
  return (
    <>
      <header className={author && compact ? 'compact' : ''}>
        <div className="bar row">
          <div className="brand">
            <span>
              <BookOpen />
            </span>
            面试手记
          </div>
          {author && (
            <nav className="workspace-nav" aria-label="工作区">
              <Link
                href={roster}
                current={page !== 'jobs'}
                disabled={busy}
                go={async () => {
                  if (await leave()) await home()
                }}
              >
                <UsersRound />
                候选人
              </Link>
              <Link
                href={jobsPath}
                current={page === 'jobs'}
                disabled={busy}
                go={async () => {
                  if (await leave()) await navigate(jobsPath)
                }}
              >
                <BriefcaseBusiness />
                岗位库
              </Link>
            </nav>
          )}
          {author && recent.length > 0 && (
            <div className="recent">
              <small>最近查看</small>
              {recent.map((item) => (
                <Link
                  key={item.id}
                  href={recordPath(item.id, item.round)}
                  label={
                    '最近查看 · ' + item.label + (item.number ? ' · 第 ' + item.number + ' 轮' : '')
                  }
                  disabled={busy}
                  current={candidate?.id === item.id}
                  go={async () => {
                    if (candidate?.id !== item.id && (await leave()))
                      await open(item.id, item.round)
                  }}
                >
                  <FileText />
                  <span>{item.label || '未命名'}</span>
                  {item.number && <small>第 {item.number} 轮</small>}
                </Link>
              ))}
            </div>
          )}
          <div className="flex">
            {author && (
              <button
                className="link rail-toggle"
                title={compact ? '展开侧栏' : '收起侧栏'}
                onClick={() => setCompact(!compact)}
              >
                {compact ? <PanelLeftOpen /> : <PanelLeftClose />}
                {compact ? '展开侧栏' : '收起侧栏'}
              </button>
            )}
            {author && (
              <button
                disabled={busy}
                className="lite user"
                title={author + ' · 切换面试官'}
                onClick={async () => {
                  if (!(await leave())) return
                  push('/')
                  await selectIdentity()
                }}
              >
                <UserRound />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{author}</span>
                <small>切换</small>
              </button>
            )}
            <Help />
          </div>
        </div>
      </header>
      <main aria-busy={busy}>
        {error != null && (
          <div className="notice" role="alert">
            {message(error)}
            {error instanceof RequestError && error.status === 404 ? (
              <a href={roster}>返回候选人列表</a>
            ) : error instanceof RequestError && error.status === 401 ? (
              <button onClick={resetInvalidWorkspace}>启用新工作区</button>
            ) : (
              <button onClick={() => (ready ? location.reload() : start())}>
                {ready ? '重新加载' : '重试'}
              </button>
            )}
          </div>
        )}

        {ready ? (
          <fieldset key={dialogKey} disabled={busy}>
            {!author ? (
              <IdentityPicker
                people={people}
                enter={enter}
                lock={setBusy}
                unlockWorkspace={needsPassword ? start : undefined}
              />
            ) : page === 'home' ? (
              <Home
                filters={filters}
                setFilters={setFilters}
                list={list}
                jobs={jobs}
                open={open}
                go={() => void navigate(newCandidate)}
              />
            ) : page === 'new' ? (
              <ProfileForm {...actions} cancel={() => void home()} />
            ) : page === 'jobs' ? (
              <>
                <Back back={() => void home()} />
                <Jobs {...actions} list={list} />
              </>
            ) : (
              candidate && (
                <RecordView
                  {...actions}
                  leaveRound={leaveRound}
                  candidate={candidate}
                  roundId={roundId}
                  focus={focus}
                  back={() => void home()}
                />
              )
            )}
          </fieldset>
        ) : (
          busy && <p role="status">正在打开工作区…</p>
        )}
      </main>
    </>
  )
}
createRoot(document.getElementById('root')!).render(
  <Access>
    {(locked) =>
      location.pathname.replace(/\/$/, '') === '/join' || location.search === '?join' ? (
        <Join locked={locked} />
      ) : (
        <App locked={locked} />
      )
    }
  </Access>,
)
