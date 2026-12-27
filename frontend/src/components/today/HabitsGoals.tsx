// Habits and the year goals, side by side (split out of pages/Today.tsx,
// Architect S8): the habit carousel (swipe, tap the ring to log) and the
// year goals with their rings. The owner (2026-11-29): "left is habit right
// is goal". Handlers come from Today unchanged.
import HabitCarousel from '../HabitCarousel'
import Insights from '../Insights'
import { type HabitView } from './types'

export default function HabitsGoals({ habits, onTick, onOpen, onAdd, best, onBest }: {
  habits: HabitView[]
  onTick: (h: HabitView) => void
  onOpen: (h: HabitView) => void
  onAdd: () => void
  best?: { name: string; emoji: string; n: number }
  onBest: () => void
}) {
  return (
    <div className="ga-split">
      <HabitCarousel habits={habits} onTick={onTick} onOpen={onOpen} onAdd={onAdd} best={best} onBest={onBest} />
      <Insights />
    </div>
  )
}
