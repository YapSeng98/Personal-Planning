import { useState } from 'react'
import { db, uuid, writeAndQueue, patchAndQueue, cleanEmoji, type Habit } from '../db/db'
import { patchFrom } from '../sync/fields'
import { syncNow } from '../sync/engine'
import { useLang } from '../lib/i18n'
import { useEscape } from '../lib/escape'

const EMOJIS = ['💧', '🏃', '📖', '🧘', '💪', '😴', '🥗', '✍️', '🌿', '💊']

export default function HabitEdit({ habit, onClose }: { habit: Habit | null; onClose: () => void }) {
  const [name, setName] = useState(habit?.name ?? '')
  const [emoji, setEmoji] = useState(cleanEmoji(habit?.emoji, habit?.name))
  // Kept as text while typing (so clearing the field doesn't snap back to 0);
  // parsed and clamped only on save.
  const [target, setTarget] = useState(habit ? String(habit.targetPerDay) : '1')
  const [submitting, setSubmitting] = useState(false)
  const { t } = useLang()
  useEscape(onClose)

  async function save() {
    if (!name.trim() || submitting) return
    setSubmitting(true)
    try {
      const h: Habit = {
        id: habit?.id ?? uuid(),
        sysId: habit?.sysId,
        name: name.trim(),
        emoji: emoji.trim() || '✅',
        frequency: 'daily',
        targetPerDay: Math.max(1, parseInt(target, 10) || 1),
        active: 1,
        deleted: 0,
        updatedAt: Date.now(),
      }
      // Editing: only what changed in this form (another device may have
      // changed the habit since it was opened).
      if (habit) await patchAndQueue(db.habits, 'habit', habit.id, patchFrom(habit, h, ['name', 'emoji', 'targetPerDay']))
      else await writeAndQueue(db.habits, 'habit', h)
      syncNow()
      onClose()
    } finally {
      setSubmitting(false)
    }
  }

  async function remove() {
    if (!habit) return
    if (!window.confirm(t('habit.deleteConfirm', { name: habit.name }))) return
    await patchAndQueue(db.habits, 'habit', habit.id, { deleted: 1, active: 0 })
    syncNow()
    onClose()
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-body">
        <input
          type="text"
          autoFocus
          autoComplete="off"
          name="habit-name"
          placeholder={t('habit.namePh')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
        />
        <div className="form-grid">
          <div className="f">
            <label className="fl">{t('habit.icon')}</label>
            <div className="emoji-row">
              {EMOJIS.map((e) => (
                <button
                  key={e}
                  type="button"
                  className={`emoji-btn ${emoji === e ? 'on' : ''}`}
                  onClick={() => setEmoji(e)}
                  aria-label={`Icon ${e}`}
                >
                  {e}
                </button>
              ))}
            </div>
          </div>
          <div className="f">
            <label className="fl">{t('habit.perDay')}</label>
            <input
              type="number" min="1" max="99" inputMode="numeric" placeholder="1"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            />
          </div>
        </div>
        </div>
        <div className="row sheet-actions" style={{ justifyContent: habit ? 'space-between' : 'flex-end' }}>
          {habit && <button className="btn btn-danger" onClick={remove} disabled={submitting}>{t('common.delete')}</button>}
          <span style={{ display: 'flex', gap: '0.6rem' }}>
            <button className="btn" onClick={onClose} disabled={submitting}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={save} disabled={submitting}>{habit ? t('habit.save') : t('habit.add')}</button>
          </span>
        </div>
      </div>
    </div>
  )
}
