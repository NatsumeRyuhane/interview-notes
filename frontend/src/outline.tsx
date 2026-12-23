import type { ReactNode } from 'react'
import { AudioLines, Check } from 'lucide-react'
import vocabulary from './vocabulary.json'

type Basis = {
  kind: 'jd' | 'cv' | 'prior_note' | 'prior_question'
  quote: string
  round_number?: number
  author?: string
}
export type Card = {
  question: string
  question_type: keyof typeof vocabulary.types | null
  tag_id: keyof typeof vocabulary.tags | null
  reference_answer: {
    summary: string
    alternatives: string[]
    limitations: string
    source: 'model_unverified'
  } | null
}
type Topic = { title: string; goal: string }
export type PreviewSection = Topic & {
  recommended_index: number
  starters: (Card & { listening_cue: string; basis: Basis[] })[]
}
export type StoredCard = Card & {
  id: string
  cue: string
  author: string
  preparation: { basis: Basis[] } | null
}
export type Note = {
  note_revision: number
  id: string
  kind: 'answer' | 'uncertainty' | 'impression'
  author: string
  original_text: string
  text: string
}
export type Evidence = { question_id: string; note_id: string; author: string; quote: string }
export type LiveQuestion = StoredCard & {
  thread_id: string
  parent_id: string | null
  asked: boolean
  answer_status: 'unasked' | 'unanswered' | 'answered'
  origin: 'prepared' | 'handwritten' | 'adopted'
  notes: Note[]
  follow_up: { evidence: Evidence[]; note_id: string; revision: number } | null
}
export type Thread = {
  id: string
  starter_id: string | null
  status: 'open' | 'closed'
  questions: LiveQuestion[]
}
export type SavedSection = Topic & {
  id: string
  primary_tag_id: keyof typeof vocabulary.tags | null
  secondary_tag_ids: (keyof typeof vocabulary.tags)[]
  starters: (StoredCard & { recommended: boolean })[]
  threads: Thread[]
}

function label(b: Basis) {
  if (b.kind === 'jd') return '岗位说明'
  if (b.kind === 'cv') return '候选人简历'
  return (
    '第 ' +
    b.round_number +
    ' 轮 · ' +
    (b.kind === 'prior_question' ? '已问问题' : '手记 · ' + b.author)
  )
}

function Question({
  card,
  cue,
  basis,
  recommended,
  manual,
}: {
  card: Card
  cue: string
  basis?: Basis[]
  recommended?: boolean
  manual?: string
}) {
  return (
    <article
      id={'id' in card ? String(card.id) : undefined}
      className={recommended ? 'recommended' : ''}
    >
      <div className="flex wrap meta">
        {manual ? (
          <strong>手写 · {manual}</strong>
        ) : recommended ? (
          <strong>
            <Check />
            推荐起始题
          </strong>
        ) : (
          <span>备选题</span>
        )}
        {card.question_type && <span title="题型">{vocabulary.types[card.question_type]}</span>}
        {card.tag_id && <span title="考察点">{vocabulary.tags[card.tag_id]}</span>}
      </div>
      <h3>{card.question || '自由记录'}</h3>
      {cue && (
        <p>
          <AudioLines /> {cue}
        </p>
      )}
      <References card={card} basis={basis} />
    </article>
  )
}

export function References({
  card,
  basis,
  evidence,
}: {
  card: Card
  basis?: Basis[]
  evidence?: Evidence[]
}) {
  const answer = card.reference_answer
  return (
    <>
      {evidence && (
        <details>
          <summary>追问依据 · {evidence.length}</summary>
          {evidence.map((e, i) => (
            <blockquote key={i}>
              <small>{e.author} · 手记摘录</small>
              <div className="source">{e.quote}</div>
            </blockquote>
          ))}
        </details>
      )}
      {basis && (
        <details>
          <summary>出题依据 · {basis.length}</summary>
          {basis.map((b, i) => (
            <blockquote key={i}>
              <small>{label(b)}</small>
              <div className="source">{b.quote}</div>
            </blockquote>
          ))}
        </details>
      )}
      {answer && (
        <details>
          <summary>参考答案 · 模型生成，未经核实</summary>
          <p>{answer.summary}</p>
          {answer.alternatives.map((a, i) => (
            <p key={i}>其他解释 · {a}</p>
          ))}
          <p>适用限制 · {answer.limitations}</p>
        </details>
      )}
    </>
  )
}

// A draft has no saved IDs. Keep temporary targets inside this page and
// reserve the real section IDs for reopening persisted material after edits.
function sectionId(topic: PreviewSection | SavedSection, index: number) {
  return 'id' in topic ? topic.id : 'outline-preview-' + index
}

export function SectionJump({ sections }: { sections: (PreviewSection | SavedSection)[] }) {
  if (sections.length < 2) return null
  return (
    <select
      className="section-jump"
      aria-label="定位板块"
      value=""
      onChange={(e) => {
        const section = document.getElementById(e.target.value)
        section?.focus({ preventScroll: true })
        section?.scrollIntoView({ block: 'start' })
      }}
    >
      <option value="" disabled hidden>
        定位板块
      </option>
      {sections.map((topic, index) => (
        <option key={index} value={sectionId(topic, index)}>
          {String(index + 1).padStart(2, '0')}　{topic.title}
        </option>
      ))}
    </select>
  )
}

export function Outline({
  sections,
  selected,
  toggle,
  action,
  editor,
}: {
  sections: (PreviewSection | SavedSection)[]
  selected?: number[]
  toggle?: (index: number) => void
  action?: (section: SavedSection) => ReactNode
  editor?: (section: SavedSection) => ReactNode
}) {
  return (
    <div className="outline">
      {sections.map((topic, index) => {
        const saved = 'id' in topic ? topic : undefined
        return (
          <section
            key={saved?.id ?? index}
            id={sectionId(topic, index)}
            tabIndex={-1}
            aria-label={topic.title}
          >
            <div className="row wrap topic-heading">
              <h2>
                <span>{String(index + 1).padStart(2, '0')}</span>
                {topic.title}
              </h2>
              {toggle && (
                <label className="flex">
                  <input
                    aria-label={'选择' + topic.title}
                    type="checkbox"
                    checked={selected?.includes(index)}
                    onChange={() => toggle(index)}
                  />
                  {selected?.includes(index) ? '已选' : '选择'}
                </label>
              )}
              {saved && action?.(saved)}
            </div>
            {topic.goal && <p>{topic.goal}</p>}
            {saved && editor?.(saved)}
            {topic.starters.map((card, i) => (
              <Question
                key={i}
                manual={'preparation' in card && !card.preparation ? card.author : undefined}
                card={card}
                recommended={
                  'recommended_index' in topic
                    ? topic.recommended_index === i
                    : 'recommended' in card && card.recommended
                }
                cue={'cue' in card ? card.cue : card.listening_cue}
                basis={'basis' in card ? card.basis : card.preparation?.basis}
              />
            ))}
            {'threads' in topic &&
              topic.threads
                .filter((t) => !t.starter_id)
                .map(
                  ({ questions: [q] }, i) =>
                    q && <Question key={'m' + i} card={q} manual={q.author} cue={q.cue} />,
                )}
            {!topic.starters.length && 'threads' in topic && !topic.threads.length && (
              <p>这个板块还没有问题。</p>
            )}
          </section>
        )
      })}
    </div>
  )
}
