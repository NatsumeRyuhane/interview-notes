import { request, RequestError, type Candidate, type Interview, type Receipt } from './api'
import type { LiveQuestion } from './outline'

// Bound each network wait independently. A timeout says nothing about whether
// SQLite committed the write, so use the same recovery path as a lost receipt.
const deadline = () => AbortSignal.timeout(10_000)

export const kinds = { answer: '现场笔记', uncertainty: '疑问', impression: '个人印象' }
export const states = { unasked: '未标为已问', unanswered: '已问 · 未记回答', answered: '已记笔记' }
type Draft = { qid: string; id?: string; text: string; base: string; version: number }
type Command = {
  path: string
  fields: object
  // Only POSTs have a receipt. For an uncertain PUT, read and compare first.
  applied?: (round: Interview) => boolean
  saved?: (id: string) => void
}
type Write = Command & {
  body: object
  receipt?: Receipt
  readFirst?: boolean
  draft?: Draft
}

export function own(q: LiveQuestion, author: string) {
  return [...q.notes].reverse().find((n) => n.author === author && n.kind === 'answer')
}

// One writer per mounted round. Drafts stay attached to their original question
// even if the visible thread changes while the server is processing a request.
export class LiveBook {
  private drafts = new Map<string, Draft>()
  private timer?: number
  private running?: Promise<boolean>
  private pending?: Write
  private composing = new Set<string>()
  private command?: Command
  error = ''
  conflict = false
  saving = false
  epoch = 0
  readonly base: string
  readonly path: string

  constructor(
    public candidate: Candidate,
    readonly iid: string,
    readonly author: string,
    private render: () => void,
    readonly guest = false,
  ) {
    const base = '/candidates/' + candidate.id
    this.base = guest ? '/panel' : base
    this.path = base + '/interviews/' + iid
  }
  get round() {
    return this.candidate.interviews.find((r) => r.id === this.iid)!
  }
  get dirty() {
    return this.drafts.size > 0 || !!this.pending || !!this.command || this.saving
  }
  get changing() {
    return !!this.command || (!!this.pending && !this.pending.draft)
  }
  get unsaved() {
    return Array.from(this.drafts.values())
  }
  get blocked() {
    return this.conflict || !!this.error
  }
  text(q: LiveQuestion) {
    return this.drafts.get(q.id)?.text ?? own(q, this.author)?.text ?? ''
  }
  compose(q: LiveQuestion, active: boolean) {
    if (active) this.composing.add(q.id)
    else {
      this.composing.delete(q.id)
      this.schedule()
    }
  }
  edit(q: LiveQuestion, text: string) {
    const key = q.id
    const note = own(q, this.author)
    const draft = this.drafts.get(key) ?? {
      qid: q.id,
      id: note?.id,
      version: note?.note_revision ?? 0,
      base: note?.text ?? '',
      text,
    }
    draft.text = text
    // After a conflict, undoing to the original base may differ from what the
    // server now holds. Keep the base for reconciliation, not for discarding edits.
    // A pending write can still replace the visible saved text.
    if (this.pending?.draft !== draft && (note ? text === note.text : !text.trim()))
      this.drafts.delete(key)
    else this.drafts.set(key, draft)
    this.epoch++
    this.render()
    this.schedule()
  }
  private schedule() {
    if (!this.timer && !this.blocked) this.timer = window.setTimeout(() => void this.flush(), 400)
  }
  dispose() {
    window.clearTimeout(this.timer)
  }

  private noteWrite(d: Draft): Command {
    const path = this.path + '/questions/' + d.qid + '/notes'
    const { id, text } = d
    if (!id)
      return { path, fields: { author: this.author, kind: 'answer', text, note_revision: 0 } }
    return {
      path: path + '/' + id,
      fields: { text, note_revision: d.version },
      applied: (r) =>
        r.questions
          .find((q) => q.id === d.qid)
          ?.notes.some((n) => n.id === id && n.text === text) ?? false,
    }
  }

  // A control action waits for earlier edits. Never queue two adoptions on a double click.
  act(command: Command) {
    if (this.changing || this.blocked || this.round.phase === 'completed') return
    this.epoch++
    this.command = command
    void this.flush()
  }

  async flush(): Promise<boolean> {
    window.clearTimeout(this.timer)
    this.timer = undefined
    if (this.running) {
      this.render()
      return this.running
    }
    if (this.blocked) return false
    if (!this.dirty) return true
    this.saving = true
    this.render()
    this.running = this.drain()
    try {
      return await this.running
    } finally {
      this.running = undefined
      this.saving = false
      this.render()
    }
  }
  private async drain() {
    try {
      while (this.pending || this.command || this.drafts.size) {
        if (!this.pending) {
          const draft = this.unsaved.find((d) => d.text.trim() && !this.composing.has(d.qid))
          if (!draft && this.drafts.size) {
            this.command = undefined
            return false
          }
          const action = draft ? this.noteWrite(draft) : this.command!
          if (!draft) this.command = undefined
          const body = {
            ...action.fields,
            revision: this.candidate.revision,
            ...(!action.applied && { operation_id: crypto.randomUUID() }),
          }
          this.pending = { ...action, body, draft }
        }
        await this.send(this.pending)
        if (this.blocked) return false
      }
      return true
    } catch (e) {
      this.command = undefined
      this.error =
        e instanceof RequestError && e.status === 422
          ? '未保存，请检查输入长度。'
          : '保存未确认。草稿仍在本页，请检查连接。'
      return false
    }
  }

  private async send(w: Write, retries = 2): Promise<void> {
    let rejected = false
    if (!w.readFirst && !w.receipt) {
      try {
        w.receipt = await request<Receipt>(w.path, w.body, w.applied ? 'PUT' : 'POST', deadline())
      } catch (e) {
        if (e instanceof RequestError && e.status === 409) {
          w.readFirst = true
          rejected = true
        } else {
          if (e instanceof RequestError && e.status === 422) this.pending = undefined
          if (w.applied) w.readFirst = true
          throw e
        }
      }
    }
    // A replay can acknowledge a very old revision. Never advance blindly or
    // merge a newer remote snapshot into the next local write without consent.
    const before = this.candidate.revision
    const latest = await request<Candidate>(this.base, undefined, 'GET', deadline())
    this.candidate = latest
    // Only rebase explicitly rejected controls when the intervening changes
    // are all notes. Never repeat a model call, uncertain write or completion.
    if (
      rejected &&
      !w.draft &&
      retries &&
      latest.revision > before &&
      latest.control_revision <= before &&
      !w.path.endsWith('/phase')
    ) {
      w.body = { ...w.body, revision: latest.revision }
      w.readFirst = false
      return this.send(w, retries - 1)
    }
    this.pending = undefined
    const applied = !!w.receipt || !!w.applied?.(this.round)
    const expected = w.receipt?.revision ?? before + 1
    if (applied && w.draft) {
      const d = w.draft
      d.id = w.receipt?.id ?? d.id
      d.version = w.receipt?.revision ?? this.remote(d)?.note_revision ?? d.version
      d.base = (w.body as { text: string }).text
      if (d.text === d.base && this.remote(d)?.text === d.base) this.drafts.delete(d.qid)
    }
    if (
      !applied ||
      (w.draft
        ? this.remote(w.draft)?.note_revision !== w.draft.version
        : latest.control_revision > expected) ||
      (this.round.phase === 'completed' && this.drafts.size)
    ) {
      this.epoch++
      this.command = undefined
      this.conflict = true
    }
    if (applied) w.saved?.(w.receipt?.id ?? '')
    this.render()
  }

  get typing() {
    return this.composing.size > 0 || this.dirty
  }
  async refresh(current: () => boolean, sync = false, background = false) {
    const latest = await request<Candidate>(this.base, undefined, 'GET', deadline())
    if (!current() || this.dirty || this.blocked) return false
    // The poll and a generation response can read the same update in parallel.
    if (latest.revision <= this.candidate.revision) return true
    if (background) {
      const next = latest.interviews.find((r) => r.id === this.iid)!
      // Another tab using this exact signature needs explicit reconciliation.
      if (
        this.typing ||
        this.round.questions.some((q) => {
          const updated = next.questions.find((n) => n.id === q.id)
          return (
            updated &&
            own(q, this.author)?.note_revision !== own(updated, this.author)?.note_revision
          )
        })
      )
        return false
    }
    const controlsChanged = latest.control_revision > this.candidate.revision
    if (controlsChanged) this.epoch++
    this.candidate = latest
    this.conflict = (!sync && controlsChanged) || this.round.phase === 'completed'
    this.render()
    return !this.conflict
  }

  retry() {
    this.error = ''
    void this.flush()
  }

  remote(d: Draft) {
    const q = this.round.questions.find((q) => q.id === d.qid)!
    return d.id ? q.notes.find((n) => n.id === d.id) : own(q, this.author)
  }
  // A concurrent correction must never be overwritten. Keep both as
  // independently attributed records if the interviewer wants the local one.
  resolve(keep: boolean) {
    if (keep) {
      for (const d of this.unsaved) {
        const remote = this.remote(d)
        if (remote?.text === d.text) this.drafts.delete(d.qid)
        else if (remote?.text !== d.base) {
          d.id = undefined
          d.version = 0
          d.base = ''
        }
      }
    } else this.drafts.clear()
    this.conflict = false
    this.render()
    void this.flush()
  }
}
