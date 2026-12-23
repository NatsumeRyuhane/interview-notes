import { useEffect, useEffectEvent, useReducer, useState, useRef, type RefObject } from 'react'
import {
  ArrowLeft,
  AudioLines,
  Check,
  CheckCheck,
  ChevronRight,
  CloudOff,
  LoaderCircle,
  Send,
  Radio,
  PenLine,
  UsersRound,
} from 'lucide-react'
import { request, RequestError, type Candidate, type Interview } from './api'
import { Link, recordPath } from './routes'
import { Invite } from './invite'
import { References, type LiveQuestion, type SavedSection, type Thread } from './outline'
import { kinds, LiveBook, own, states } from './liveBook'
import vocabulary from './vocabulary.json'
import { useFollowUp } from './followUp'
import './live.css'

function remaining(s: SavedSection) {
  return s.starters.filter((a) => !s.threads.some((t) => t.starter_id === a.id))
}
function locate(round: Interview, id: string | null) {
  return round.sections.find((s) => s.threads.some((t) => t.questions.some((q) => q.id === id)))
}
function initial(round: Interview) {
  const qid =
    round.current_question_id ??
    round.sections[0]?.threads.find((t) => t.status === 'open')?.questions.at(-1)?.id ??
    ''
  return { sid: (locate(round, qid) ?? round.sections[0]).id, qid }
}

function Recovery({ book }: { book: LiveBook }) {
  const blanks = book.unsaved.filter((d) => !d.text.trim())
  if (!book.blocked && !blanks.length) return null
  return (
    <div className="notice" role="alert">
      {book.error && (
        <>
          {book.error}
          <button onClick={() => book.retry()}>重试保存</button>
        </>
      )}
      {book.conflict && <strong>记录已更新，请核对。未覆盖其他人的修改。</strong>}
      {book.unsaved.map((d) => {
        const q = book.round.questions.find((q) => q.id === d.qid)!
        const remote = book.remote(d)
        return (
          <div key={d.qid}>
            <p>{q.question} · 现场笔记</p>
            {book.conflict && remote && (
              <p className="source">
                已保存 · {remote.author}　{remote.text}
              </p>
            )}
            {d.text.trim() ? (
              <details>
                <summary>复制本页草稿</summary>
                <textarea readOnly value={d.text} />
              </details>
            ) : (
              <>
                已保存的笔记不能清空。
                <button onClick={() => book.edit(q, d.base)}>恢复原文</button>
              </>
            )}
          </div>
        )
      })}
      {book.conflict && (
        <div className="flex wrap">
          {book.unsaved.length > 0 && book.round.phase === 'started' && (
            <button onClick={() => book.resolve(true)}>保留我的草稿，冲突笔记另存</button>
          )}
          <button onClick={() => book.resolve(false)}>
            {book.round.phase === 'completed'
              ? '舍弃本页草稿，进入回看'
              : book.unsaved.length
                ? '舍弃草稿，使用已存记录'
                : '知道了'}
          </button>
        </div>
      )}
    </div>
  )
}

function Notes({ q, book, onEdit }: { q: LiveQuestion; book: LiveBook; onEdit: () => void }) {
  const others = q.notes.filter((n) => own(q, book.author)?.id !== n.id)
  return (
    <>
      <textarea
        aria-label="现场笔记"
        autoFocus
        maxLength={20000}
        placeholder="记录回答、关键词或疑问"
        value={book.text(q)}
        onChange={(e) => {
          onEdit()
          book.edit(q, e.target.value)
        }}
        onCompositionStart={() => book.compose(q, true)}
        onCompositionEnd={() => book.compose(q, false)}
        onBlur={() => {
          book.compose(q, false)
          void book.flush()
        }}
      />
      <div className="row wrap notes-meta">
        <small>{book.author} · 现场笔记</small>
        <small role="status" className="save-status">
          {book.saving && <LoaderCircle className="waiting-icon" aria-hidden />}
          {!book.dirty && !book.blocked && own(q, book.author) && <CheckCheck aria-hidden />}
          {book.blocked
            ? '待核对'
            : book.saving
              ? '保存中…'
              : book.dirty
                ? '待保存'
                : own(q, book.author)
                  ? '已保存'
                  : '自动保存'}
        </small>
      </div>
      {others.length > 0 && (
        <details className="other-records">
          <summary>其他记录 · {others.length}</summary>
          {others.map((n) => (
            <p key={n.id} className="source">
              <strong>
                {n.author} · {kinds[n.kind]}
              </strong>
              {'　'}
              {n.text}
            </p>
          ))}
        </details>
      )}
    </>
  )
}

type Props = {
  guest?: boolean
  candidate: Candidate
  round: Interview
  author: string
  open: (id: string, round?: string) => Promise<void>
  leaveRound: RefObject<(() => Promise<boolean>) | undefined>
}
export function Live({
  candidate,
  round: original,
  author,
  open,
  leaveRound,
  guest = false,
}: Props) {
  const [, render] = useReducer((v: number) => v + 1, 0)
  const [book] = useState(() => new LiveBook(candidate, original.id, author, render, guest))
  const round = book.round
  const [position, setPosition] = useState(() => initial(original))
  const activeCard = useRef<HTMLElement>(null)
  const [writing, setWriting] = useState<Record<string, string>>({})
  const [syncMessage, setSyncMessage] = useState('')
  const writingVersion = useRef(0)
  const [expanded, setExpanded] = useState(false)
  const [finish, setFinish] = useState(false)
  const [ending, setEnding] = useState(false)
  const visited = useRef(new Map<string, string>())
  const section = round.sections.find((s) => s.id === position.sid)!
  const next = round.sections[round.sections.indexOf(section) + 1]
  const q = round.questions.find((q) => q.id === position.qid)
  const thread = section.threads.find((t) => t.id === q?.thread_id)
  const follow = useFollowUp(book, section.id, q, append)
  const frozen = book.changing || book.blocked || ending
  const shared = round.current_question_id
  const draftKey = q?.id ?? section.id
  const draft = writing[draftKey] ?? ''
  const hasWriting = Object.values(writing).some((v) => v.trim())
  function write(text: string) {
    writingVersion.current++
    setWriting((old) => ({ ...old, [draftKey]: text }))
  }

  const [connection, setConnection] = useState('连接中')
  const [manualSync, setManualSync] = useState<'idle' | 'pending' | 'done'>('idle')
  useEffect(() => {
    if (manualSync !== 'done') return
    const timer = window.setTimeout(() => setManualSync('idle'), 2000)
    return () => window.clearTimeout(timer)
  }, [manualSync])
  const [expired, setExpired] = useState(false)
  const lastEdit = useRef(0)
  // A handwritten opening question may be visible before the host has set
  // any shared pointer. Only explicit navigation opts out of the first move.
  const following = useRef(true)
  const poll = useEffectEvent(async (signal: AbortSignal) => {
    try {
      const epoch = book.epoch
      const { revision } = await request<{ revision: number }>(
        book.path + '/sync',
        undefined,
        'GET',
        AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      )
      if (signal.aborted) return
      setConnection('已连接')
      if (revision <= book.candidate.revision || book.typing || book.blocked) return
      const current = () => !signal.aborted && epoch === book.epoch
      if (!(await book.refresh(current, true, true))) return
      const id = book.round.current_question_id
      // Follow only from the previous live question. Browsing and recent
      // typing pin the recorder to their own question until an explicit sync.
      if (
        guest &&
        id &&
        id !== shared &&
        following.current &&
        (!shared || position.qid === shared) &&
        Date.now() - lastEdit.current > 3000
      )
        view(locate(book.round, id)!, id)
    } catch (e) {
      if (signal.aborted) return
      if (guest && e instanceof RequestError && e.status === 401) setExpired(true)
      else if (e instanceof RequestError && e.status === 403) setConnection('访问已过期')
      else setConnection('正在重连')
    }
  })
  useEffect(() => {
    if (expired) return
    const controller = new AbortController()
    let timer: number
    async function check() {
      await poll(controller.signal)
      if (!controller.signal.aborted) timer = window.setTimeout(check, 1000)
    }
    void check()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [expired])
  useEffect(() => () => book.dispose(), [book])
  useEffect(() => {
    function before(e: BeforeUnloadEvent) {
      if (book.dirty || hasWriting) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', before)
    leaveRound.current = async () => {
      const version = writingVersion.current
      return (
        !ending &&
        (await book.flush()) &&
        !book.dirty &&
        version === writingVersion.current &&
        (!hasWriting || confirm('离开后将清除未发送的手写草稿，确定离开？'))
      )
    }
    return () => {
      leaveRound.current = undefined
      window.removeEventListener('beforeunload', before)
    }
  }, [book, ending, hasWriting, leaveRound])

  // A deliberate sync can change the private view. Ignore its response once
  // typing or browsing resumes so it cannot redirect an ongoing conversation.
  async function sync() {
    const epoch = book.epoch
    const version = writingVersion.current
    const current = () => book.epoch === epoch && version === writingVersion.current
    setSyncMessage('')
    setManualSync('pending')
    try {
      if (!(await book.flush()) || !current() || !(await book.refresh(current, true))) {
        setManualSync('idle')
        return
      }
      const id = book.round.current_question_id
      if (!id) setSyncMessage('本轮暂未设置现场题。')
      else if (id === position.qid) {
        // Rejoining the same question should not discard a valid suggestion.
        // refresh() still invalidates edits and conflicting revisions as usual.
        following.current = true
        setExpanded(false)
        activeCard.current?.scrollIntoView({ block: 'nearest' })
      } else view(locate(book.round, id)!, id)
      setManualSync('done')
    } catch {
      setManualSync('idle')
      if (current()) setSyncMessage('同步失败，请检查网络后重试。')
    }
  }

  function view(s: SavedSection, id = '') {
    following.current = id === book.round.current_question_id
    setSyncMessage('')
    follow.clear()
    book.epoch++
    const target = s.threads.find((t) => t.questions.some((item) => item.id === id))
    if (target) visited.current.set(target.id, id)
    setExpanded(false)
    setPosition({ sid: s.id, qid: id })
    setFinish(false)
  }
  function share(id: string) {
    book.act({
      path: book.path + '/current-question',
      fields: { current_question_id: id },
      applied: (r) => r.current_question_id === id,
    })
  }
  function append(fields: object, manual: boolean) {
    const version = writingVersion.current
    const epoch = book.epoch + 1
    book.act({
      path:
        book.path +
        '/sections/' +
        section.id +
        '/threads' +
        (thread ? '/' + thread.id + '/questions' : ''),
      fields: { author, ...(thread && { parent_id: q!.id }), ...fields },
      saved: (id) => {
        const s = book.round.sections.find((s) => s.id === section.id)!
        const child = thread ? id : s.threads.find((t) => t.id === id)!.questions[0].id
        if (version !== writingVersion.current) return
        if (manual)
          setWriting((old) => (old[draftKey] === draft ? { ...old, [draftKey]: '' } : old))
        if (book.epoch !== epoch) return
        view(s, child)
        share(child)
      },
    })
  }
  function status(t: Thread, value: 'open' | 'closed') {
    const epoch = book.epoch + 1
    book.act({
      path: book.path + '/sections/' + section.id + '/threads/' + t.id,
      fields: { status: value },
      applied: (r) =>
        r.sections.find((s) => s.id === section.id)?.threads.find((item) => item.id === t.id)
          ?.status === value,
      saved: () => {
        if (value === 'closed' && book.epoch === epoch) view(section)
      },
    })
  }

  async function complete() {
    setEnding(true)
    if ((await book.flush()) && !book.dirty) {
      book.act({
        path: book.path + '/phase',
        fields: { phase: 'completed', author },
        applied: (r) => r.phase === 'completed',
      })
      await book.flush()
    }
    setEnding(false)
  }
  // Keep one recent exchange in view on longer threads. Older questions
  // remain keyboard accessible without moving the shared interview position.
  const currentIndex = thread?.questions.findIndex((item) => item.id === q?.id) ?? -1
  const folded = currentIndex > 2 ? currentIndex - 1 : 0
  function previous(item: LiveQuestion, i: number) {
    return (
      <button
        key={item.id}
        className="past"
        title={item.question || '自由记录'}
        onClick={() => view(section, item.id)}
      >
        <span>
          {i + 1}　{item.id === shared && <Radio aria-label="现场题" />}{' '}
          {item.question || '自由记录'}
        </span>
        <small>
          {book.text(item) ||
            item.notes.find((n) => n.kind === 'answer')?.text ||
            states[item.answer_status]}
        </small>
        <ChevronRight />
      </button>
    )
  }

  const done = round.phase === 'completed'
  const recorders = new Set(round.questions.flatMap((item) => item.notes.map((n) => n.author)))
  useEffect(() => {
    if (done && !book.conflict) void open(candidate.id, round.id)
  }, [done, book.conflict])
  if (done && !book.conflict)
    return <button onClick={() => void open(candidate.id, round.id)}>回看面试</button>
  return (
    <div className="live">
      <div className="row wrap live-head">
        <div className="flex wrap">
          {guest ? (
            <button
              className="link"
              disabled={ending}
              onClick={async () => {
                if (expired && book.dirty) {
                  if (confirm('退出会丢失本页草稿，已复制需要保留的内容？')) void open(candidate.id)
                } else if (await leaveRound.current?.()) void open(candidate.id)
              }}
            >
              <ArrowLeft />
              {candidate.label} · 退出同场
            </button>
          ) : (
            <Link
              className="link"
              href={recordPath(candidate.id)}
              disabled={ending}
              go={async () => {
                if (await leaveRound.current?.()) void open(candidate.id)
              }}
            >
              <ArrowLeft />
              {candidate.label} · 面试概览
            </Link>
          )}
          <strong>第 {round.number} 轮</strong>
          <span className="phase started">{done ? '已完成' : '面试中'}</span>
          {!expired && (
            <small role="status" className="sync-status">
              {connection === '已连接' ? (
                <span className="online-dot" aria-hidden />
              ) : connection === '连接中' ? (
                <LoaderCircle className="waiting-icon" aria-hidden />
              ) : (
                <CloudOff aria-hidden />
              )}
              {manualSync === 'done' && connection === '已连接' ? '已同步' : connection}
            </small>
          )}
          {recorders.size > 1 && (
            <small className="recorders" title={[...recorders].join('、')}>
              <UsersRound aria-hidden />
              {recorders.size} 人已记录
            </small>
          )}
          {!guest && !done && <Invite path={book.path} />}
          {!done && !expired && (
            <button
              className="link"
              disabled={frozen || manualSync === 'pending'}
              aria-busy={manualSync === 'pending'}
              onClick={sync}
              title="读取最新记录并回到共享现场题"
            >
              {manualSync === 'pending' ? (
                <LoaderCircle className="waiting-icon" aria-hidden />
              ) : (
                <Radio />
              )}
              同步现场
            </button>
          )}
        </div>
        {!guest && (
          <button className="link" disabled={ending || done} onClick={() => setFinish(true)}>
            <Check />
            结束面试
          </button>
        )}
        {guest && <strong>{author} · 同场记录</strong>}
      </div>
      {expired && (
        <p className="notice" role="alert">
          本轮已结束或访问已失效。请复制未保存的笔记后退出同场。
        </p>
      )}
      {connection === '访问已过期' && (
        <p role="alert" className="notice">
          请保留本页，在新标签页
          <a href="/" target="_blank" rel="noopener">
            验证密码
          </a>
          后回来重试保存。
        </p>
      )}
      {!expired && guest && shared && shared !== q?.id && (
        <div className="notice row wrap">
          <span role="status">现场题已切换，可继续补记。</span>
          <button className="lite" disabled={frozen || manualSync === 'pending'} onClick={sync}>
            跟上主持人
          </button>
        </div>
      )}
      {syncMessage && <p role="status">{syncMessage}</p>}
      {(finish || book.blocked) && hasWriting && (
        <details className="notice" open={done}>
          <summary>查看未发送的手写草稿</summary>
          {Object.entries(writing).map(
            ([key, value]) =>
              value.trim() && (
                <div key={key}>
                  {round.questions.find((item) => item.id === key)?.question ||
                    round.sections.find((s) => s.id === key)?.title}
                  <textarea readOnly value={value} />
                </div>
              ),
          )}
        </details>
      )}
      {done && book.conflict && <p>本轮已由其他面试官结束。请先复制要保留的草稿，再进入回看。</p>}
      {finish && !done && (
        <div className="notice row wrap">
          结束后本轮只供回看。请先确认同事已保存笔记。{hasWriting && '未发送的手写草稿会丢弃。'}
          <div>
            <button onClick={() => setFinish(false)}>取消</button>
            <button className="primary" disabled={ending || book.blocked} onClick={complete}>
              确认结束
            </button>
          </div>
        </div>
      )}
      <Recovery book={book} />
      <fieldset disabled={ending || done || expired} className="live-grid">
        <button
          className="toggle-nav"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {section.title} · {remaining(section).length} 待选{' '}
          <span>
            {expanded ? '收起' : '查看板块与问题串'} <ChevronRight />
          </span>
        </button>
        <nav className={'panel sections' + (expanded ? ' expanded' : '')} aria-label="面试导航">
          {round.sections.map((s, i) => (
            <div key={s.id}>
              <button
                className="section-title"
                aria-pressed={section === s}
                onClick={() => view(s)}
              >
                <small>{String(i + 1).padStart(2, '0')}</small>
                {s.title}
                <small>
                  {writing[s.id]?.trim() ? '有草稿 · ' : ''}
                  {remaining(s).length} 待选
                </small>
              </button>
              {s.threads.map((t, index) => (
                <button
                  key={t.id}
                  className="thread"
                  aria-current={thread === t}
                  title={t.questions[0].question}
                  onClick={() =>
                    view(
                      s,
                      visited.current.get(t.id) ??
                        t.questions.find((item) => item.id === shared)?.id ??
                        t.questions.at(-1)!.id,
                    )
                  }
                >
                  <span>
                    {index + 1}. {t.questions[0].question || '自由记录'}
                  </span>
                  <small>
                    {t.questions.some((item) => item.id === shared) && (
                      <>
                        <Radio /> 现场 ·{' '}
                      </>
                    )}
                    {t.questions.some((item) => writing[item.id]?.trim()) && '有草稿 · '}
                    {t.status === 'closed' ? '已结束 · ' : ''}
                    {t.questions.filter((item) => item.answer_status !== 'unasked').length} /{' '}
                    {t.questions.length} 已问
                  </small>
                </button>
              ))}
            </div>
          ))}
          {!guest && (
            <details>
              <summary>面试开始时的岗位说明</summary>
              <p className="source">{round.jd_snapshot || '当时未填写岗位说明'}</p>
            </details>
          )}
        </nav>
        <div className="conversation">
          {q && thread ? (
            <>
              {folded > 0 && (
                <details className="earlier" key={'earlier-' + q.id}>
                  <summary>更早的问题 · {folded}</summary>
                  {thread.questions.slice(0, folded).map(previous)}
                </details>
              )}
              {thread.questions.slice(folded).map((item, i) =>
                item.id !== q.id ? (
                  previous(item, i + folded)
                ) : (
                  <section
                    className="panel current"
                    key={q.id}
                    ref={activeCard}
                    aria-label="当前问题"
                  >
                    <div className="row wrap meta">
                      <strong>
                        {section.title} · {q.parent_id ? '追问' : '起始题'} {currentIndex + 1}
                      </strong>
                      {q.tag_id && <span>{vocabulary.tags[q.tag_id]}</span>}
                      {shared === q.id ? (
                        <span>
                          <Radio /> 现场题
                        </span>
                      ) : (
                        !guest &&
                        thread.status === 'open' && (
                          <button className="link" disabled={frozen} onClick={() => share(q.id)}>
                            设为现场题
                          </button>
                        )
                      )}
                    </div>
                    <h2>{q.question || '自由记录'}</h2>
                    <p>
                      <AudioLines /> {q.cue || '区分对方做过的事和设想。'}
                    </p>
                    <Notes
                      key={q.id}
                      q={q}
                      book={book}
                      onEdit={() => {
                        lastEdit.current = Date.now()
                        follow.editSource()
                      }}
                    />
                    <div className="row wrap foot">
                      <div className="flex wrap">
                        {!guest && q.answer_status !== 'answered' && (
                          <button
                            className="link"
                            disabled={frozen}
                            onClick={() =>
                              book.act({
                                path: book.path + '/questions/' + q.id,
                                fields: { question: q.question, cue: q.cue, asked: !q.asked },
                                applied: (r) =>
                                  r.questions.find((item) => item.id === q.id)?.asked === !q.asked,
                              })
                            }
                          >
                            {q.asked ? '已问 · 撤销标记' : '标记已问'}
                          </button>
                        )}
                        <References
                          card={q}
                          basis={q.preparation?.basis}
                          evidence={q.follow_up?.evidence}
                        />
                      </div>
                      {!guest && thread.status === 'open' && follow.button}
                    </div>
                  </section>
                ),
              )}
            </>
          ) : (
            <section className="panel current">
              <h2>{section.title}</h2>
              {guest && <p>选择问题串或同步现场。</p>}
              {!guest && <p>{section.goal || '选择问题串或手写起始题。'}</p>}
              {!guest &&
                remaining(section).map((a) => (
                  <button
                    className="starter"
                    key={a.id}
                    disabled={frozen}
                    onClick={() => append({ starter_id: a.id }, false)}
                  >
                    <small>{a.recommended ? '推荐' : '备选'}</small>
                    {a.question}
                    <ChevronRight />
                  </button>
                ))}
            </section>
          )}
          {!guest &&
            (thread?.status === 'closed' ? (
              <>
                {draft && (
                  <label>
                    未发送的手写追问
                    <textarea readOnly value={draft} />
                  </label>
                )}
                <button className="lite" disabled={frozen} onClick={() => status(thread, 'open')}>
                  重新打开问题串
                </button>
              </>
            ) : (
              <section aria-label="建议追问" className="panel suggestions">
                <h3>
                  <PenLine /> {q ? '下一问' : '手写起始题'}
                </h3>
                <div className="flex manual-line">
                  <textarea
                    aria-label={q ? '手写追问' : '手写起始题'}
                    value={draft}
                    onChange={(e) => write(e.target.value)}
                    maxLength={1000}
                    placeholder={q ? '输入手写追问' : '输入起始题'}
                  />
                  <button
                    disabled={frozen || !draft.trim()}
                    className="lite"
                    onClick={() =>
                      append({ question: draft.trim(), ...(q && { origin: 'handwritten' }) }, true)
                    }
                  >
                    <Send />
                    {q ? '发送' : '开始提问'}
                  </button>
                </div>
                {q && follow.suggestions}
              </section>
            ))}
          {!guest && (
            <div className="flex wrap moves">
              {thread?.status === 'open' && (
                <button disabled={frozen} onClick={() => status(thread, 'closed')}>
                  结束追问
                </button>
              )}
              {q && <button onClick={() => view(section)}>换一道题</button>}
              {next && (
                <button className="link" onClick={() => view(next)}>
                  下一板块
                  <ChevronRight />
                </button>
              )}
            </div>
          )}
        </div>
      </fieldset>
    </div>
  )
}
