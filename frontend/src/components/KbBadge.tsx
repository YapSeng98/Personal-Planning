import Icon from './Icon'
import { useLang } from '../lib/i18n'
import { kbProgress, type KbCount } from '../lib/knowledge'
import type { Task } from '../db/db'

/** The badge on a task Knowledge made: "Knowledge · 2/4" (parts of its plan
    done, from the Planner's own rows), or just "Knowledge". */
export default function KbBadge({ task, counts }: { task: Pick<Task, 'source' | 'sourceRef'>; counts: Map<string, KbCount> }) {
  const { t } = useLang()
  const p = kbProgress(task, counts)
  return (
    <span className="tbrief tkb" title={t('kb.badgeTitle')}>
      <Icon name="book" size={11} strokeWidth={2.2} />{t('kb.badge')}{p && <span className="num"> · {p}</span>}
    </span>
  )
}
