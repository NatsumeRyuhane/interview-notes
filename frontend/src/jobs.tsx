import { Material } from './material'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BriefcaseBusiness, ChevronRight, PencilLine, Plus, Search, X } from 'lucide-react'
import { Link, jobPath, jobsPath } from './routes'
import { creation, message, request, RequestError, statuses, type Job, type Summary } from './api'

type Close = { close: () => void }
export type JobActions = {
  jobs: Job[]
  onSaved: (job: Job) => void
  lock: (busy: boolean) => void
}

function Modal({
  title,
  children,
  close,
  saving = false,
  edit,
}: Close & { title: string; children: ReactNode; saving?: boolean; edit?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      className="posting-modal"
      onCancel={(e) => {
        e.preventDefault()
        if (!saving) close()
      }}
    >
      <div className="row modal-head">
        <h2>{title}</h2>
        <div className="flex modal-controls">
          {edit && (
            <button className="link" onClick={edit}>
              <PencilLine />
              编辑岗位说明
            </button>
          )}
          <button
            type="button"
            aria-label="关闭"
            disabled={saving}
            className="lite"
            onClick={close}
          >
            <X />
          </button>
        </div>
      </div>
      {children}
    </dialog>
  )
}

export function JobPreview({ job, close, edit }: Close & { job: Job; edit?: () => void }) {
  const lines = job.jd.trim().split(/\r?\n/)
  if (lines[0] === '# ' + job.title || lines[0] === '# SYNTHETIC · ' + job.title) lines.shift()
  return (
    <Modal title={job.title} close={close} edit={edit}>
      <div className="posting-text" tabIndex={0}>
        {job.jd.trim() ? <Material text={lines.join('\n') || job.title} /> : <p>暂无岗位说明</p>}
      </div>
    </Modal>
  )
}

export function JobEditor({ jobs, lock, onSaved, close, job }: JobActions & Close & { job?: Job }) {
  const [title, setTitle] = useState(job?.title ?? ''),
    [jd, setJD] = useState(job?.jd ?? ''),
    [error, setError] = useState('')
  const [create] = useState(creation),
    [saving, setSaving] = useState(false)
  const duplicate = !job && jobs.some((j) => j.title === title.trim())
  async function save() {
    lock(true)
    setSaving(true)
    setError('')
    try {
      const fields = { title: title.trim(), jd }
      const receipt = job
        ? await request<{ id: string; revision: number }>(
            '/jobs/' + job.id,
            { revision: job.revision, jd },
            'PUT',
          )
        : await create('/jobs', fields)
      onSaved({ ...fields, ...receipt })
      close()
    } catch (e) {
      setError(
        e instanceof RequestError && e.status === 409
          ? '岗位已变更或重名。请复制草稿，重新打开岗位库。'
          : message(e),
      )
    } finally {
      lock(false)
      setSaving(false)
    }
  }
  return (
    <Modal title={job ? '编辑岗位说明' : '新增岗位'} close={close} saving={saving}>
      <form
        className="posting-form"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        {job ? (
          <h3>{job.title}</h3>
        ) : (
          <label>
            岗位名称 <b>*</b>
            <input
              required
              maxLength={100}
              value={title}
              placeholder="应用工程师"
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
        )}
        {duplicate && (
          <p role="alert" className="notice">
            岗位已存在，请选用或更名。
          </p>
        )}
        <label>
          岗位说明 <small>选填</small>
          <textarea
            maxLength={12000}
            value={jd}
            onChange={(e) => setJD(e.target.value)}
            placeholder="岗位职责、任职要求"
          />
          {jd.length >= 10800 && <small role="status">还可输入 {12000 - jd.length} 字</small>}
        </label>
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        <div className="row actions">
          <small>{job && '仅影响后续准备，已开始的面试保留原要求。'}</small>
          <button className="lite" type="button" onClick={close}>
            取消
          </button>
          <button
            className="primary"
            disabled={!title.trim() || duplicate || saving || jd === job?.jd}
          >
            {job ? '更新岗位说明' : '保存岗位'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function Jobs({ list, ...props }: JobActions & { list: Summary[] }) {
  const [editor, setEditor] = useState<Job | 'new'>()
  const [preview, setPreview] = useState<Job | undefined>(() =>
    props.jobs.find((job) => job.id === new URLSearchParams(location.search).get('id')),
  )
  function closePreview() {
    setPreview(undefined)
    history.replaceState(history.state, '', jobsPath)
  }
  const [query, setQuery] = useState('')
  const shown = props.jobs.filter((j) => j.title.toLowerCase().includes(query.trim().toLowerCase()))
  const counts = new Map<string, Record<Summary['status'], number>>()
  for (const { job_id, status } of list) {
    if (!job_id) continue
    const totals = counts.get(job_id) ?? { active: 0, hired: 0, rejected: 0 }
    totals[status]++
    counts.set(job_id, totals)
  }
  const columns = Object.keys(statuses) as Summary['status'][]
  return (
    <>
      <div className="row wrap">
        <h1>岗位库</h1>
        <button className="primary" onClick={() => setEditor('new')}>
          <Plus />
          新增岗位
        </button>
      </div>
      <div className="row job-filters">
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label="搜索岗位"
            placeholder="搜索岗位名称"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <small role="status">{shown.length} 个岗位</small>
      </div>
      <div className="panel postings">
        {!!shown.length && (
          <div className="posting-columns" aria-hidden="true">
            <span>岗位名称</span>
            {columns.map((key) => (
              <span key={key}>{statuses[key]}</span>
            ))}
          </div>
        )}
        {shown.map((j) => (
          <Link
            key={j.id}
            className="posting"
            href={jobPath(j.id)}
            go={() => {
              history.replaceState(history.state, '', jobPath(j.id))
              setPreview(j)
            }}
          >
            <span className="job-icon">
              <BriefcaseBusiness />
            </span>
            <span>
              {j.title}
              {!j.jd.trim() && <small className="posting-missing">　暂无岗位说明</small>}
            </span>
            {columns.map((key) => (
              <small className={'posting-total ' + key} key={key}>
                <span>{statuses[key]} </span>
                {counts.get(j.id)?.[key] ?? 0} 人
              </small>
            ))}
            <ChevronRight />
          </Link>
        ))}
        {!shown.length && (
          <div className="empty">
            <BriefcaseBusiness aria-hidden="true" />
            <strong>{query ? '没有匹配的岗位' : '暂无岗位'}</strong>
            {!query && <small>可关联多位候选人。</small>}
          </div>
        )}
      </div>
      {preview && (
        <JobPreview
          job={preview}
          edit={() => {
            setEditor(preview)
            closePreview()
          }}
          close={closePreview}
        />
      )}
      {editor && (
        <JobEditor
          {...props}
          job={editor === 'new' ? undefined : editor}
          onSaved={(job) => {
            props.onSaved(job)
            setQuery('')
          }}
          close={() => setEditor(undefined)}
        />
      )}
    </>
  )
}
