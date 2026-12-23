import { Material } from './material'
import { Live } from './live'
import { Preparation } from './preparation'
import { useEffect, useState } from 'react'
import {
  ArrowRight,
  BriefcaseBusiness,
  FileText,
  PencilLine,
  Plus,
  ArrowLeft,
  Play,
  ChevronRight,
  X,
} from 'lucide-react'
import {
  creation,
  message,
  request,
  statuses,
  phases,
  type Job,
  type Interview,
  type Candidate,
} from './api'
import { Link, recordPath } from './routes'
import { avatarText, Back } from './directory'
import { JobPreview, JobEditor, type JobActions } from './jobs'
import { RoundReview } from './review'

type Actions = JobActions & {
  author: string
  open: (id: string, round?: string, focus?: string) => Promise<void>
}
export function ProfileForm({
  candidate,
  open,
  lock,
  jobs,
  cancel,
  onSaved,
}: Actions & { candidate?: Candidate; cancel: () => void }) {
  const [label, setLabel] = useState(candidate?.label ?? '')
  const [cv, setCV] = useState(candidate?.cv ?? '')
  const [choice, setChoice] = useState(candidate?.job_id ?? '')
  const [adding, setAdding] = useState(false)
  const [preview, setPreview] = useState<Job>()
  const role = jobs.find((j) => j.id === choice)
  const [error, setError] = useState('')
  const [create] = useState(creation)
  async function save() {
    if (!role) return
    lock(true)
    setError('')
    try {
      const data = { label: label.trim(), cv, job_id: role.id }
      if (candidate) {
        await request(
          '/candidates/' + candidate.id,
          { ...data, revision: candidate.revision },
          'PUT',
        )
        await open(candidate.id)
      } else {
        const person = await create('/candidates', data)
        await open(person.id)
      }
    } catch (e) {
      setError(message(e))
    } finally {
      lock(false)
    }
  }
  return (
    <>
      <form
        className="panel pad profile-editor"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <h1>{candidate ? '编辑候选人' : '新建候选人'}</h1>
        <div className="grid profile-fields">
          <label>
            姓名或代号 <b>*</b>
            <input
              required
              maxLength={80}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
          <div>
            <label>
              应聘岗位 <b>*</b>
              <select required value={choice} onChange={(e) => setChoice(e.target.value)}>
                <option disabled value="">
                  {jobs.length ? '从岗位库选择' : '请先新增岗位'}
                </option>
                {jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title}
                  </option>
                ))}
              </select>
            </label>
            <div className="row wrap">
              <button
                type="button"
                className="link"
                aria-haspopup="dialog"
                onClick={() => setAdding(true)}
              >
                <Plus />
                新增岗位
              </button>
              {role && (
                <button
                  type="button"
                  className="link"
                  aria-haspopup="dialog"
                  onClick={() => setPreview(role)}
                >
                  <FileText />
                  查看岗位说明
                </button>
              )}
            </div>
          </div>
        </div>
        <label className="resume">
          <span>
            <FileText />
            候选人简历 <small>选填</small>
          </span>
          <textarea
            maxLength={24000}
            value={cv}
            onChange={(e) => setCV(e.target.value)}
            placeholder="粘贴简历正文"
          />
          <small className="count">
            {cv.length >= 21600 && `还可输入 ${24000 - cv.length} 字`}
          </small>
        </label>
        {error && (
          <p role="alert" className="notice">
            {error}
          </p>
        )}
        <div className="row actions">
          <small>请勿填写真实个人信息。生成时，相关内容将发送至外部模型。</small>
          <button type="button" className="lite" onClick={cancel}>
            取消
          </button>
          <button className="primary" disabled={!label.trim() || !role}>
            {candidate ? '保存修改' : '保存候选人'}
            <ArrowRight />
          </button>
        </div>
      </form>
      {adding && (
        <JobEditor
          jobs={jobs}
          lock={lock}
          onSaved={(job) => {
            onSaved(job)
            setChoice(job.id)
          }}
          close={() => setAdding(false)}
        />
      )}
      {preview && <JobPreview job={preview} close={() => setPreview(undefined)} />}
    </>
  )
}

function MaterialButton({ candidate, field }: { candidate: Candidate; field: 'jd' | 'cv' }) {
  const id = 'preview-' + field
  const title = field === 'cv' ? '简历' : '岗位说明'
  const Icon = field === 'cv' ? FileText : BriefcaseBusiness
  return (
    <div className="profile-preview">
      <button popoverTarget={id} aria-haspopup="dialog">
        <Icon />
        {title}
      </button>
      <div id={id} popover="auto" role="dialog" aria-label={title}>
        <div className="row">
          <h2>{title}</h2>
          <button className="link" aria-label="关闭" popoverTarget={id} popoverTargetAction="hide">
            <X />
          </button>
        </div>
        <div className="source" tabIndex={0}>
          <Material text={candidate[field].trim() ? candidate[field] : '未填写'} />
        </div>
      </div>
    </div>
  )
}

function Documents({ candidate }: { candidate: Candidate }) {
  return (
    <div className="documents">
      {(['jd', 'cv'] as const).map((k) => (
        <details key={k}>
          <summary>
            {k === 'jd' ? '岗位说明' : '候选人简历'} {!candidate[k].trim() && <small>未填写</small>}
          </summary>
          <div className="source">
            <Material text={candidate[k] || '暂无材料'} />
          </div>
        </details>
      ))}
    </div>
  )
}

function RoundSummary({ round }: { round: Interview }) {
  const underway = round.phase === 'completed' || round.phase === 'started'
  const asked = round.questions.filter((q) => q.answer_status !== 'unasked').length
  const notes = round.questions.reduce((sum, q) => sum + q.notes.length, 0)
  const total = round.sections.reduce(
    (n, s) => n + s.starters.length + s.threads.filter((t) => !t.starter_id).length,
    0,
  )
  return (
    <div className="round-info">
      <div className="flex wrap">
        <h2>第 {round.number} 轮</h2>
        <span className={'phase ' + round.phase}>{phases[round.phase]}</span>
      </div>
      <p>
        {round.started_by ? round.started_by + ' 主持' : round.author + ' 准备'}
        {round.started_by && round.started_by !== round.author && ' · ' + round.author + ' 准备'}
        {round.completed_by &&
          round.completed_by !== round.started_by &&
          ' · ' + round.completed_by + ' 结束'}
        {underway && ` · 已问 ${asked} 题 · ${notes} 条笔记`}
        {!underway && total > 0 && ` · ${total} 道起始题`}
      </p>
    </div>
  )
}

export function RecordView(
  props: Actions & {
    leaveRound: React.RefObject<(() => Promise<boolean>) | undefined>
    candidate: Candidate
    roundId: string
    focus?: string
    back: () => void
  },
) {
  const { candidate, author, open, lock, roundId, focus, back } = props
  const [edit, setEdit] = useState(false),
    [error, setError] = useState('')
  const [unsaved, setUnsaved] = useState(false)
  const [create] = useState(creation)
  const { interviews, id, revision } = candidate
  const path = '/candidates/' + id
  const round = interviews.find((r) => r.id === roundId)
  useEffect(() => {
    if (!unsaved) return
    props.leaveRound.current = async () => confirm('离开会清除未保存的提纲或草稿。确定离开？')
    return () => {
      props.leaveRound.current = undefined
    }
  }, [unsaved, props.leaveRound])
  const outdated = (r: Interview) =>
    r.phase === 'prepared' && r.jd_snapshot != null && r.jd_snapshot !== candidate.jd
  const completed = interviews.filter((r) => r.phase === 'completed').length
  const title = props.jobs.find((j) => j.id === candidate.job_id)?.title
  async function update(action: () => Promise<string | undefined>) {
    lock(true)
    setError('')
    try {
      await open(id, await action())
    } catch (e) {
      setError(message(e))
    } finally {
      lock(false)
    }
  }
  function add() {
    void update(async () => (await create(path + '/interviews', { author, revision })).id)
  }
  function start(r: Interview, reviewed = false) {
    void update(async () => {
      await request(
        path + '/interviews/' + r.id + '/phase',
        { revision, author, phase: 'started', reviewed_jd: reviewed },
        'PUT',
      )
      return r.id
    })
  }
  function change(status: string) {
    void update(async () => {
      await request(path + '/status', { revision, status }, 'PUT')
      return undefined
    })
  }
  const alert = error && (
    <p className="notice" role="alert">
      {error}
    </p>
  )
  if (edit) return <ProfileForm {...props} cancel={() => setEdit(false)} />
  if (round) {
    if (round.phase === 'started')
      return (
        <Live
          candidate={candidate}
          round={round}
          author={author}
          open={open}
          leaveRound={props.leaveRound}
        />
      )
    const done = round.phase === 'completed'
    return (
      <>
        <Link
          className="link back"
          href={recordPath(id)}
          go={async () => {
            if (!props.leaveRound.current || (await props.leaveRound.current())) void open(id)
          }}
        >
          <ArrowLeft />
          {candidate.label} · 面试概览
        </Link>
        <div className="panel pad round-header">
          <div className="row wrap">
            <RoundSummary round={round} />
            {round.phase === 'prepared' && (
              <button
                className="primary"
                disabled={unsaved}
                onClick={() => start(round, outdated(round))}
              >
                <Play />
                {outdated(round) ? '沿用提纲并开始' : '开始面试'}
              </button>
            )}
          </div>
          {outdated(round) && (
            <div className="notice" role="status">
              <strong>岗位要求已更新</strong>
              <p>请对照最新岗位说明核对提纲，可补充问题或重新生成。</p>
              <details>
                <summary>查看准备时的岗位说明</summary>
                <Material text={round.jd_snapshot || '当时未填写岗位说明'} />
              </details>
            </div>
          )}
          {done && (
            <details>
              <summary>面试开始时的岗位说明</summary>
              <Material text={round.jd_snapshot || '当时未填写岗位说明'} />
            </details>
          )}
          {unsaved && round.phase === 'prepared' && <p>开始前请先保存或关闭草稿。</p>}
          {alert}
          {!done && (
            <>
              <div className="divider" />
              <Documents candidate={candidate} />
            </>
          )}
        </div>
        {done ? (
          <RoundReview round={round} />
        ) : (
          <Preparation
            onDraft={setUnsaved}
            initial={focus}
            candidate={candidate}
            author={author}
            round={round}
            open={open}
            lock={lock}
          />
        )}
      </>
    )
  }
  return (
    <>
      <Back back={back} />
      <div className="panel pad candidate-header">
        <div className="row wrap">
          <div className="profile-details flex wrap">
            <div className="profile-summary">
              <span className="avatar" aria-hidden="true">
                {avatarText(candidate.label)}
              </span>
              <div>
                <h1>{candidate.label || '未命名候选人'}</h1>
                <p>
                  <BriefcaseBusiness /> {title ?? '待关联岗位'}
                </p>
              </div>
            </div>
            <div className="flex">
              <MaterialButton candidate={candidate} field="cv" />
              <MaterialButton candidate={candidate} field="jd" />
            </div>
          </div>
          <div className="flex wrap">
            <select
              value={candidate.status}
              aria-label="招聘状态"
              onChange={(e) => change(e.target.value)}
            >
              {Object.entries(statuses).map(([id, v]) => (
                <option key={id} value={id}>
                  {v}
                </option>
              ))}
            </select>
            <button className="link" onClick={() => setEdit(true)}>
              <PencilLine />
              编辑资料
            </button>
          </div>
        </div>
      </div>
      <div className="panel pad prepare rounds">
        <div className="row wrap">
          <h2>面试记录 {completed > 0 && <small>已完成 {completed} 轮</small>}</h2>
          <button
            className={interviews.some((r) => r.phase !== 'completed') ? 'lite' : 'primary'}
            onClick={add}
          >
            <Plus />
            新建面试
          </button>
        </div>
        {alert}
        {!interviews.length && <p>暂无面试记录</p>}
        {[...interviews].reverse().map((r) => (
          <div key={r.id} className="row wrap history">
            <RoundSummary round={r} />
            <div className="flex wrap">
              <Link
                href={recordPath(id, r.id)}
                className={r.phase === 'completed' || r.phase === 'prepared' ? 'link' : 'primary'}
                go={() => void open(id, r.id)}
              >
                {
                  {
                    draft: '继续准备',
                    prepared: outdated(r) ? '核对新要求' : '查看提纲',
                    started: '继续面试',
                    completed: '回看面试',
                  }[r.phase]
                }
                <ChevronRight />
              </Link>
              {r.phase === 'prepared' && !outdated(r) && (
                <button className="primary" onClick={() => start(r)}>
                  <Play />
                  开始面试
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </>
  )
}
