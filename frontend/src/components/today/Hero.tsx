// Today's greeting row (split out of pages/Today.tsx, Architect S8; Lumen
// 2026-12-24): the date and week as a label, the greeting as the page's
// title, and on laptops the big clock in its own column. Phones show the
// date and the clock in the top row instead (Shell), so nothing overlaps.
import Clock from '../Clock'

export default function Hero({ greeting, dateLabel }: { greeting: string; dateLabel: string }) {
  return (
    <header className="ga-hero today-hero">
      <div className="th-text">
        <div className="lbl th-date num">{dateLabel}</div>
        <h1 className="hero-hi">{greeting}</h1>
      </div>
      <div className="bigclock hero-clock" aria-hidden><Clock /></div>
    </header>
  )
}
