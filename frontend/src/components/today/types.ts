// Shapes shared by Today (pages/Today.tsx) and its sections.
import { type Habit, type Task } from '../../db/db'

export interface HabitView extends Habit {
  doneToday: number
  streak: number
  /** Last 7 days, oldest → today: did the log reach the daily target? */
  week: boolean[]
}

export interface Momentum {
  series: number[]
  weekDone: number
  /** done in the 7 days before those — the "vs" on the Last 7 days card */
  prevDone: number
  streak: number
  /** Which habit the best-streak number belongs to — shown so the tile is never ambiguous. */
  streakHabit?: { id: string; name: string; emoji: string }
}


export interface Reminder {
  task: Task
  /** Days until the task is due (0 = today, 1 = tomorrow, ...). */
  daysUntilDue: number
}
