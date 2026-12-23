import { useEffect, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import './interaction.css'

// A request has no reliable percentage or ETA. Keep elapsed time local to this
// indicator so the writing surface never re-renders on a clock tick.
export function GenerationWait({
  label,
  hint,
  outline,
}: {
  label: string
  hint: string
  outline?: boolean
}) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const start = performance.now()
    const timer = window.setInterval(
      () => setElapsed(Math.floor((performance.now() - start) / 1000)),
      1000,
    )
    return () => window.clearInterval(timer)
  }, [])
  return (
    <>
      <div className="generation-wait">
        <LoaderCircle className="waiting-icon" aria-hidden />
        <div role="status">
          <strong>{label}</strong>
          <small>{hint}</small>
        </div>
        <span role="timer" aria-label="已等待">
          已等待 {elapsed} 秒
        </span>
      </div>
      {outline && (
        <div className="outline-loading" aria-hidden>
          <div />
          <div />
        </div>
      )}
    </>
  )
}
