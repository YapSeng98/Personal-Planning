import { useEffect, useState } from 'react'

/** The time, HH:MM, changing on the minute (Lumen: no seconds, so the page
    is still between minutes — 0 layouts at rest). It sits in its own column
    (the phone's top row, the laptop's greeting row), so it can never cover
    the greeting. */
export default function Clock({ className = '' }: { className?: string }) {
  const read = () => new Date().toTimeString().slice(0, 5)
  const [now, setNow] = useState(read)
  useEffect(() => {
    let id = 0
    const tick = () => {
      setNow(read())
      const d = new Date()
      id = window.setTimeout(tick, (60 - d.getSeconds()) * 1000 - d.getMilliseconds() + 50)
    }
    tick()
    const on = () => { if (!document.hidden) { window.clearTimeout(id); tick() } }
    document.addEventListener('visibilitychange', on)
    return () => { window.clearTimeout(id); document.removeEventListener('visibilitychange', on) }
  }, [])
  return <time className={`clock num ${className}`} dateTime={now}><span className="hc-time">{now}</span></time>
}
