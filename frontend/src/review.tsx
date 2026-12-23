import { useRef, useState } from 'react'
import type { Interview } from './api'
import { References, type LiveQuestion } from './outline'
import { kinds, states } from './liveBook'

function Entry({
  q,
  author,
  parent,
  order,
}: {
  q: LiveQuestion
  author: string
  parent?: LiveQuestion
  order: number
}) {
  const notes = q.notes.filter((n) => !author || n.author === author)
  const origin = {
    prepared: '提纲起始题',
    handwritten: q.parent_id ? '手写追问' : '手写起始题',
    adopted: '已采用追问',
  }
  return (
    <article className="exchange">
      <div className="question-copy">
        <span className="question-number" aria-hidden="true">
          {String(order).padStart(2, '0')}
        </span>
        <small>
          {origin[q.origin]} · {q.author} · {states[q.answer_status]}
        </small>
        <h3>{q.question || '自由记录'}</h3>
        {parent && <p>接续问题 · {parent.question || '自由记录'}</p>}
        <References card={q} basis={q.preparation?.basis} evidence={q.follow_up?.evidence} />
      </div>
      <div className="note-list">
        {notes.map((n) => (
          <div className="recorded" key={n.id} tabIndex={-1}>
            <small>
              <strong>{n.author}</strong> · {kinds[n.kind]}
            </small>
            <p className="source">{n.text}</p>
            {n.original_text !== n.text && (
              <details>
                <summary>查看初稿</summary>
                <p className="source">{n.original_text}</p>
              </details>
            )}
          </div>
        ))}
        {!notes.length && <small>{author ? '该记录人无笔记' : '暂无笔记'}</small>}
      </div>
    </article>
  )
}

export function RoundReview({ round }: { round: Interview }) {
  const [author, setAuthor] = useState('')
  const [thread, setThread] = useState('')
  const people = new Set(round.questions.flatMap((q) => q.notes.map((n) => n.author)))
  const threads = round.sections.flatMap((s) => s.threads)
  const review = useRef<HTMLElement>(null)
  const matchingNotes = author
    ? threads
        .filter((t) => !thread || thread === t.id)
        .flatMap((t) => t.questions)
        .flatMap((q) => q.notes)
        .filter((n) => n.author === author).length
    : 0
  const unused = round.sections.flatMap((s) =>
    s.starters
      .filter((a) => !s.threads.some((t) => t.starter_id === a.id))
      .map((a) => ({ title: s.title, card: a })),
  )
  return (
    <section className="panel pad prepare review" ref={review}>
      <div className="row wrap review-toolbar">
        <h2>问答记录</h2>
        {author && (
          <div className="row review-match">
            <small role="status">{matchingNotes} 条笔记</small>
            {matchingNotes > 0 && (
              <button
                className="link"
                onClick={() => {
                  const first = review.current?.querySelector<HTMLElement>('.recorded')
                  first?.focus({ preventScroll: true })
                  first?.scrollIntoView({ block: 'center' })
                }}
              >
                定位首条
              </button>
            )}
          </div>
        )}
        <div className="flex wrap">
          <select
            aria-label="按问题串回看"
            value={thread}
            onChange={(e) => setThread(e.target.value)}
          >
            <option value="">全部问题串</option>
            {round.sections.map(
              (s) =>
                s.threads.length > 0 && (
                  <optgroup key={s.id} label={s.title}>
                    {s.threads.map((t, i) => (
                      <option key={t.id} value={t.id}>
                        {i + 1}. {t.questions[0].question || '自由记录'}
                      </option>
                    ))}
                  </optgroup>
                ),
            )}
          </select>
          <select
            aria-label="按记录人回看"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
          >
            <option value="">全部记录人</option>
            {[...people].map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </div>
      </div>
      <small className="review-caption">笔记可能含个人判断，请核对上下文。</small>
      {!threads.length && <p>暂无问题串</p>}
      {round.sections.map((s) =>
        s.threads.map(
          (t, i) =>
            (!thread || thread === t.id) && (
              <section
                key={t.id}
                className="review-thread"
                aria-label={s.title + ' · 问题串 ' + (i + 1)}
              >
                <h3>
                  {s.title} · 问题串 {i + 1}
                </h3>
                {t.questions.map((q, index) => (
                  <Entry
                    key={q.id}
                    order={index + 1}
                    q={q}
                    author={author}
                    parent={
                      t.questions[index - 1]?.id === q.parent_id
                        ? undefined
                        : t.questions.find((item) => item.id === q.parent_id)
                    }
                  />
                ))}
              </section>
            ),
        ),
      )}
      {unused.length > 0 && (
        <details className="review-thread">
          <summary>未使用的起始题 · {unused.length}</summary>
          {unused.map(({ title, card }) => (
            <article key={card.id}>
              <small>
                {title} · {card.author}
              </small>
              <h3>{card.question}</h3>
              <References card={card} basis={card.preparation?.basis} />
            </article>
          ))}
        </details>
      )}
    </section>
  )
}
