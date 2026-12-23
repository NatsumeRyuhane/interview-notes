// Format only headings, bold labels and list items. Keep the original input
// for generation and citations, and never interpret pasted HTML or links.
export function Material({ text }: { text: string }) {
  return (
    <div className="material">
      {text.split(/\r?\n/).map((line, i) => {
        const heading = line.match(/^#{1,3}\s+(.+)$/)
        if (heading) return <h3 key={i}>{heading[1]}</h3>
        if (!line.trim()) return null
        const item = line.replace(/^[-*] +/, '')
        return (
          <p key={i} className={item === line ? undefined : 'bullet'}>
            {item
              .split(/(\*\*[^*]+\*\*)/)
              .map((part, j) => (j % 2 ? <strong key={j}>{part.slice(2, -2)}</strong> : part))}
          </p>
        )
      })}
    </div>
  )
}
