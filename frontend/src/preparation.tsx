import { useEffect, useRef, useState } from 'react'
import { ListChecks, ListTree, PenLine, Plus } from 'lucide-react'
import { creation, message, request, type Candidate, type Interview } from './api'
import { Outline, SectionJump, type PreviewSection, type SavedSection } from './outline'
import vocabulary from './vocabulary.json'
import { GenerationWait } from './GenerationWait'

type Preview = {
  candidate_id: string
  interview_id: string
  revision: number
  request_seq: number
  taxonomy_version: string
  status: 'complete' | 'limited' | 'insufficient'
  missing_inputs: string[]
  reason: string | null
  sections: PreviewSection[]
}
type Props = {
  onDraft: (unsaved: boolean) => void
  author: string
  candidate: Candidate
  round: Interview
  initial?: string
  lock: (busy: boolean) => void
  open: (id: string, round: string, focus?: string) => Promise<void>
}

// Keyed by the selected candidate and round. A late result cannot reach another round.
export function Preparation({ onDraft, author, candidate, round, open, lock, initial }: Props) {
  const [priorities, setPriorities] = useState<string[]>([])
  const [preview, setPreview] = useState<Preview>()
  const [selected, setSelected] = useState<number[]>([])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [editor, setEditor] = useState<SavedSection>()
  const [manual, setManual] = useState(false)
  const [editError, setEditError] = useState('')
  const [question, setQuestion] = useState('')
  const [cue, setCue] = useState('')
  const [create] = useState(creation)
  const saved = useRef<HTMLHeadingElement>(null)
  const previewTitle = useRef<HTMLHeadingElement>(null)
  const alert = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (initial)
      (document.getElementById(initial) ?? saved.current)?.scrollIntoView({ block: 'start' })
  }, [initial])
  useEffect(() => {
    if (preview && !manual) previewTitle.current?.scrollIntoView({ block: 'start' })
  }, [preview])
  useEffect(() => {
    if (error && !manual) alert.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  const sequence = useRef(0)
  const path = '/candidates/' + candidate.id + '/interviews/' + round.id
  const missing = [
    !candidate.jd.trim() ? '岗位说明' : '',
    !candidate.cv.trim() ? '候选人简历' : '',
  ].filter(Boolean)
  const hasDraft = !!preview?.sections.length

  const unsaved = pending || hasDraft || !!editor || manual || !!question.trim() || !!cue.trim()
  useEffect(() => onDraft(unsaved), [onDraft, unsaved])

  async function generate() {
    const seq = ++sequence.current
    const target = {
      candidate_id: candidate.id,
      interview_id: round.id,
      revision: candidate.revision,
      request_seq: seq,
    }
    setPending(true)
    setError('')
    try {
      const draft = await request<Preview>('/prepare', { ...target, priority_tag_ids: priorities })
      if (seq !== sequence.current) return
      if (
        draft.candidate_id !== target.candidate_id ||
        draft.interview_id !== target.interview_id ||
        draft.revision !== target.revision ||
        draft.request_seq !== seq ||
        draft.taxonomy_version !== vocabulary.version
      ) {
        setError('提纲与当前记录不一致，请重新打开候选人。')
        return
      }
      setPreview(draft)
      setSelected(draft.sections.map((_, i) => i))
    } catch (e) {
      if (seq === sequence.current) setError(message(e))
    } finally {
      if (seq === sequence.current) setPending(false)
    }
  }

  async function save(handwritten: boolean, custom?: FormData) {
    let fields
    if (editor && custom)
      fields = {
        question: question.trim(),
        cue: cue.trim(),
        question_type: custom.get('type'),
        tag_id: custom.get('tag'),
        recommended: false,
      }
    else if (handwritten) fields = { question: question.trim(), cue: cue.trim(), asked: false }
    else {
      if (!preview || !selected.length) return
      fields = {
        taxonomy_version: preview.taxonomy_version,
        sections: preview.sections.filter((_, i) => selected.includes(i)),
      }
    }
    ++sequence.current
    setPending(false)
    setEditError('')
    lock(true)
    setError('')
    try {
      const receipt = await create(
        path +
          (editor
            ? '/sections/' + editor.id + '/starters'
            : handwritten
              ? '/questions'
              : '/outlines'),
        {
          revision: candidate.revision,
          author,
          ...fields,
        },
      )
      // A saved outline unlocks the start action at the top. Only an inline
      // addition needs to reopen at the edited card, which may be far below it.
      await open(candidate.id, round.id, editor ? receipt.id : undefined)
    } catch (e) {
      if (editor) setEditError(message(e))
      else setError(message(e))
    } finally {
      lock(false)
    }
  }

  const form = (
    <form
      className="manual"
      onSubmit={(e) => {
        e.preventDefault()
        void save(true, new FormData(e.currentTarget))
      }}
    >
      <label>
        起始问题
        <textarea
          autoFocus
          maxLength={editor ? 200 : 1000}
          placeholder="输入待核实的问题"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
      </label>
      <label>
        追问提示（选填）
        <input
          maxLength={editor ? 120 : 500}
          value={cue}
          onChange={(e) => setCue(e.target.value)}
        />
      </label>
      {editor?.primary_tag_id && (
        <div className="grid">
          <label>
            题型
            <select required name="type" defaultValue="">
              <option value="" disabled>
                选择题型
              </option>
              {Object.entries(vocabulary.types).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            考察点
            <select name="tag">
              {[editor.primary_tag_id, ...editor.secondary_tag_ids].map((k) => (
                <option key={k} value={k}>
                  {vocabulary.tags[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {editError && (
        <p className="notice" role="alert">
          {editError}
        </p>
      )}
      <div className="row wrap">
        {editor ? (
          <button
            type="button"
            className="link"
            onClick={() => {
              setEditor(undefined)
              setQuestion('')
              setCue('')
              setEditError('')
            }}
          >
            取消
          </button>
        ) : (
          <small>存入「自由记录」，默认未问。{hasDraft && '保存会清除未保存的预览。'}</small>
        )}
        <button className="primary" disabled={!question.trim()}>
          <Plus />
          {editor ? '加入备选题' : '保存手写题'}
        </button>
      </div>
    </form>
  )
  return (
    <div className="panel pad prepare">
      <div className="row wrap">
        <h2>面试提纲</h2>
        <div className="flex wrap">
          <button
            className="lite"
            disabled={!!editor}
            aria-expanded={manual}
            onClick={() => setManual(!manual)}
          >
            <PenLine />
            手写问题
          </button>
          <button
            className={hasDraft || manual || round.phase === 'prepared' ? 'lite' : 'primary'}
            disabled={missing.length === 2 || pending || !!editor}
            onClick={generate}
          >
            <ListTree />
            {pending ? '生成中…' : preview ? '重新生成' : '生成提纲'}
          </button>
        </div>
      </div>
      {missing.length > 0 && (
        <p>
          {missing.length === 2
            ? '补充简历或岗位后可生成提纲，也可直接手写。'
            : '缺少' + missing[0] + '，仅依据现有材料准备。'}
        </p>
      )}
      {missing.length < 2 && (
        <>
          <p>模型会读取岗位、简历及可用的前轮问答。</p>
          <details className="priorities">
            <summary>
              优先考察{priorities.length ? ' · 已选 ' + priorities.length : ' · 选填'}
            </summary>
            <div className="flex wrap">
              {Object.entries(vocabulary.tags).map(([id, label]) => (
                <button
                  key={id}
                  aria-pressed={priorities.includes(id)}
                  disabled={pending}
                  onClick={() =>
                    setPriorities(
                      priorities.includes(id)
                        ? priorities.filter((t) => t !== id)
                        : [...priorities, id],
                    )
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </details>
        </>
      )}
      {pending && (
        <GenerationWait outline label="正在生成提纲" hint="可先手写，保存后将取消预览。" />
      )}
      {error && (
        <p className="notice" role="alert" ref={alert}>
          {error}
        </p>
      )}
      {manual && form}
      {preview && (
        <>
          <div className="divider" />
          <div className="row wrap">
            <h2 ref={previewTitle}>
              {hasDraft ? '提纲预览' : '暂无建议'}{' '}
              {hasDraft && (
                <small role="status">
                  {preview.sections.length} 个板块 ·{' '}
                  {preview.sections.reduce((n, s) => n + s.starters.length, 0)} 题 · 未保存
                </small>
              )}
            </h2>
            <button className="link" onClick={() => setPreview(undefined)}>
              关闭预览
            </button>
          </div>
          {preview.reason && <p>{preview.reason}</p>}
          {hasDraft && (
            <>
              <p>请核对出题依据。重新生成会替换预览。</p>
              <div className="outline-preview">
                <Outline
                  key={preview.request_seq}
                  sections={preview.sections}
                  selected={selected}
                  toggle={(i) =>
                    setSelected(
                      selected.includes(i) ? selected.filter((n) => n !== i) : [...selected, i],
                    )
                  }
                />
                <div className="row selection-footer">
                  <SectionJump sections={preview.sections} />
                  {preview.sections.length > 1 && (
                    <button
                      className="link toggle-sections"
                      onClick={() =>
                        setSelected(
                          selected.length === preview.sections.length
                            ? []
                            : preview.sections.map((_, index) => index),
                        )
                      }
                    >
                      {selected.length === preview.sections.length ? '取消全选' : '全选'}
                    </button>
                  )}
                  <small role="status">
                    {question.trim() || cue.trim() ? (
                      '请先处理手写草稿。'
                    ) : (
                      <>
                        已选 {selected.length} / {preview.sections.length} 个板块
                        <span className="question-count">
                          {' '}
                          ·{' '}
                          {selected.reduce(
                            (sum, index) => sum + preview.sections[index].starters.length,
                            0,
                          )}{' '}
                          题
                        </span>
                      </>
                    )}
                  </small>
                  <button
                    className="primary"
                    disabled={!selected.length || pending || !!(question.trim() || cue.trim())}
                    onClick={() => save(false)}
                  >
                    <ListChecks />
                    保存所选板块
                  </button>
                </div>
              </div>
            </>
          )}
        </>
      )}
      {round.sections.length > 0 && (
        <>
          <div className="divider" />
          <div className="row wrap">
            <h2 ref={saved}>
              本轮已保存 <small>{round.sections.length} 个板块</small>
            </h2>
            {!hasDraft && <SectionJump sections={round.sections} />}
          </div>
          {hasDraft && <p>保存或关闭预览后，可继续在板块中添加问题。</p>}
          <Outline
            sections={round.sections}
            action={(section) =>
              section.primary_tag_id &&
              editor?.id !== section.id && (
                <button
                  className="link"
                  disabled={!!editor || manual || pending || hasDraft || !!question || !!cue}
                  onClick={() => setEditor(section)}
                >
                  <Plus />
                  添加问题
                </button>
              )
            }
            editor={(section) => editor?.id === section.id && form}
          />
        </>
      )}
    </div>
  )
}
