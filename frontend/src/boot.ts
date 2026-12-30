// Imported first by main.tsx (Architect M2, 2026-12-30): the update check starts before any other module of the app runs.
// A throw while the rest loads (29 Dec: a build without its settings threw at import) can then no longer stop the installed
// app from finding the fixed version; index.html's start watchdog shows "Planner couldn't start · Reload" meanwhile.
import { startUpdates } from './lib/pwaUpdate'

startUpdates()
