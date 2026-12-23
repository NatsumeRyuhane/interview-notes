import { useEffect, useRef, useState } from 'react'
import { ArrowDown, Check, MessageSquarePlus } from 'lucide-react'
import { GenerationWait } from './GenerationWait'
import { request, RequestError } from './api'
import { LiveBook, own } from './liveBook'
import { References, type Card, type Evidence, type LiveQuestion } from './outline'
import vocabulary from './vocabulary.json'

type Suggestion = Card & {
  listening_cue: string
  reason: string
  evidence: Evidence[]
}
type Target = {
  candidate_id: string
  interview_id: string
  section_id: string
  thread_id: string
  question_id: string
  note_id: string
  request_seq: number
  revision: number
}
type Group = Target & {
  taxonomy_version: string
  status: 'ok' | 'insufficient' | 'exhausted'
  suggestions: Suggestion[]
  reason: string | null
  consider_moving_on: boolean
}
type Preview = { epoch: number; pending?: number; error?: string; group?: Group }
type Previous = Pick<Card, 'tag_id' | 'question'>[]

function currentEvidence(group: Group, book: LiveBook) {
  const answers = book.round.questions.find((item) => item.id === group.question_id)?.notes
  const author = answers?.find((n) => n.id === group.note_id)?.author
  return (
    group.revision >= book.candidate.control_revision &&
    !answers?.some(
      (n) => n.author === author && n.kind === 'answer' && n.note_revision > group.revision,
    ) &&
    group.suggestions.every((card) =>
      card.evidence.every((e) =>
        book.round.questions
          .find((q) => q.id === e.question_id)
          ?.notes.some((n) => n.id === e.note_id && n.note_revision <= group.revision),
      ),
    )
  )
}

function valid(group: Group, target: Target, book: LiveBook) {
  return (
    group.taxonomy_version === vocabulary.version &&
    (Object.keys(target) as (keyof Target)[]).every((k) => group[k] === target[k]) &&
    Array.isArray(group.suggestions) &&
    group.suggestions.length <= 3 &&
    (group.status === 'ok'
      ? group.suggestions.length > 0 && group.reason === null
      : ['insufficient', 'exhausted'].includes(group.status) &&
        !group.suggestions.length &&
        typeof group.reason === 'string') &&
    group.suggestions.every(
      (card) =>
        card.question_type &&
        Object.hasOwn(vocabulary.types, card.question_type) &&
        card.tag_id &&
        Object.hasOwn(vocabulary.tags, card.tag_id) &&
        card.question.trim() &&
        card.listening_cue.trim() &&
        card.evidence.length <= 3 &&
        card.evidence[0]?.question_id === target.question_id &&
        (!card.reference_answer ||
          (card.question_type === 'knowledge' &&
            card.reference_answer.source === 'model_unverified')) &&
        card.evidence[0]?.note_id === target.note_id &&
        card.evidence.every(
          (e) =>
            e.quote.trim() &&
            book.round.questions
              .find((item) => item.id === e.question_id)
              ?.notes.some(
                (n) =>
                  n.id === e.note_id &&
                  n.kind === 'answer' &&
                  n.author === e.author &&
                  n.text.includes(e.quote),
              ),
        ),
    )
  )
}

export function useFollowUp(
  book: LiveBook,
  section: string,
  q: LiveQuestion | undefined,
  append: (fields: object, manual: boolean) => void,
) {
  const choices = useRef<HTMLDivElement>(null)
  const sequence = useRef(0)
  const history = useRef<{ id: string; text: string; items: Previous }>(undefined)
  const [preview, setPreview] = useState<Preview>()
  const [picked, pick] = useState<Suggestion>()
  const [focus, setFocus] = useState('')
  const [changed, setChanged] = useState(false)
  const answers = q?.notes.filter((n) => n.kind === 'answer') ?? []
  const current = preview?.epoch === book.epoch ? preview : undefined
  const stale = current?.group && !currentEvidence(current.group, book)
  const group = stale ? undefined : current?.group
  const mine = q && own(q, book.author)
  const noteId = focus || mine?.id || answers[0]?.id

  function clear(id = '', sourceChanged = false) {
    sequence.current++
    history.current = undefined
    setChanged(sourceChanged && !!(changed || current?.pending || group?.suggestions.length))
    setFocus(id)
    setPreview(undefined)
    pick(undefined)
  }
  useEffect(
    () => () => {
      sequence.current++
    },
    [],
  )

  async function generate() {
    if (!q) return
    const seq = ++sequence.current
    const epoch = book.epoch
    const latest = () => sequence.current === seq && book.epoch === epoch
    pick(undefined)
    setChanged(false)
    setPreview({ epoch, pending: seq })
    // Wait only for persistence, never hold the writer during the model call.
    const saved = await book.flush()
    if (!latest()) return
    const parent = book.round.questions.find((item) => item.id === q.id)!
    const note_id = focus || own(parent, book.author)?.id || noteId
    if (!saved || !note_id) {
      setPreview({ epoch, error: '请先保存本题笔记。' })
      return
    }
    const text = parent.notes.find((n) => n.id === note_id)?.text
    if (!text) {
      setPreview({ epoch, error: '请重新选择笔记。' })
      return
    }
    if (history.current?.id !== note_id || history.current.text !== text)
      history.current = { id: note_id, text, items: [] }
    const previous = history.current.items
    const target: Target = {
      candidate_id: book.candidate.id,
      interview_id: book.iid,
      section_id: section,
      thread_id: q.thread_id,
      question_id: q.id,
      note_id,
      revision: book.candidate.revision,
      request_seq: seq,
    }
    try {
      const result = await request<Group>(
        '/follow-up',
        {
          ...target,
          previous_suggestions: previous,
        },
        'POST',
        AbortSignal.timeout(30_000),
      )
      if (!latest()) return
      // A reply can sit in transit while another tab changes this candidate.
      if (!(await book.refresh(latest)) || !latest()) return
      if (!valid(result, target, book)) {
        setPreview({ epoch, error: '无法核对追问依据，请重试或手写。' })
        return
      }
      previous.push(...result.suggestions.map(({ question, tag_id }) => ({ question, tag_id })))
      setPreview({ epoch, group: result })
    } catch (e) {
      if (!latest()) return
      if (e instanceof RequestError) {
        try {
          await book.refresh(latest)
        } catch {
          /* Preserve drafts even if the read fails. */
        }
        if (!latest()) return
      }
      let error = '暂时无法生成追问，请重试或手写。'
      if (e instanceof RequestError) {
        if (e.status === 413) error = '本轮记录较长，可继续手写追问。'
        if (e.status === 503) error = '尚未配置模型，可继续手写追问。'
        if (e.status === 429) error = '生成请求较多，请稍后重试或手写追问。'
        if (e.status === 403) error = e.message
      } else if (e instanceof DOMException && e.name === 'TimeoutError') {
        error = '等待超时，可先手写追问。'
      }
      setPreview({ epoch, error })
    }
  }
  function adopt() {
    if (
      !group ||
      !picked ||
      book.dirty ||
      !currentEvidence(group, book) ||
      preview?.epoch !== book.epoch
    )
      return
    const { question, tag_id, question_type, reference_answer, listening_cue, evidence, reason } =
      picked
    append(
      {
        origin: 'adopted',
        question,
        tag_id,
        question_type,
        reference_answer,
        cue: listening_cue,
        follow_up: { revision: group.revision, note_id: group.note_id, evidence, reason },
      },
      false,
    )
  }
  const disabled = book.blocked || book.changing
  const button = q && (
    <>
      {!mine && answers.length === 1 && !book.text(q).trim() && (
        <small>依据 {answers[0].author} 的手记</small>
      )}
      {answers.length > 1 && (
        <label className="note-source">
          <small>依据笔记</small>
          <select
            aria-label="追问所据笔记"
            value={noteId}
            onChange={(e) => clear(e.target.value, true)}
          >
            {answers.map((n) => (
              <option key={n.id} value={n.id}>
                {n.author} · {n.text.slice(0, 20)}
              </option>
            ))}
          </select>
        </label>
      )}
      {!!group?.suggestions.length && (
        <button
          className="link jump-suggestions"
          onClick={() => {
            choices.current?.querySelector('button')?.focus({ preventScroll: true })
            choices.current?.scrollIntoView({ block: 'nearest' })
          }}
        >
          <ArrowDown />
          查看 {group.suggestions.length} 条建议
        </button>
      )}
      <button
        className={(current?.pending || group ? 'lite' : 'primary') + ' generate'}
        onMouseDown={(e) => e.preventDefault()}
        title={!noteId && !book.text(q).trim() ? '先记录本题回答，再生成追问' : undefined}
        disabled={disabled || (!noteId && !book.text(q).trim())}
        onClick={generate}
      >
        <MessageSquarePlus />
        {current?.pending || group ? '换一组追问' : '生成追问'}
      </button>
    </>
  )
  const notice = changed && (
    <small className="source-change" role="status">
      笔记已变更，请重新生成追问。
    </small>
  )
  const suggestions = current && (
    <div className="suggested" ref={choices}>
      {current.pending && (
        <GenerationWait
          key={current.pending}
          label="正在生成追问"
          hint="可先手写。改笔记或换题后建议失效。"
        />
      )}
      {stale && <p role="status">依据的笔记已修订，请重新生成追问。</p>}
      {current.error && (
        <p role="alert" className="notice">
          {current.error}
        </p>
      )}
      {group && (
        <>
          {group.reason && <p>{group.reason}</p>}

          {group.suggestions.map((card) => (
            <button
              key={card.question}
              className="choice"
              aria-pressed={picked === card}
              onClick={() => pick(card)}
            >
              <span>{card.tag_id && vocabulary.tags[card.tag_id]}</span>
              {card.question}
              {picked === card && <Check className="chosen-mark" aria-hidden />}
            </button>
          ))}
          <div className="row wrap follow-actions">
            <div className="flex wrap">
              {!picked && group.consider_moving_on && <small>可考虑换题。</small>}
              {picked && (
                <References key={picked.question} card={picked} evidence={picked.evidence} />
              )}
            </div>
            <div className="flex">
              {!!group.suggestions.length && <small>建议可能误读手记，请核对前提</small>}
              <button
                className="link"
                onClick={() => {
                  pick(undefined)
                  setPreview(undefined)
                }}
              >
                忽略
              </button>
              {!!group.suggestions.length && (
                <button className="primary" disabled={disabled || !picked} onClick={adopt}>
                  采用追问
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
  return { button, suggestions: notice || suggestions, clear, editSource: () => clear('', true) }
}
