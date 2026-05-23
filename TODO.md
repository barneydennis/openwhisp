# Openwhisp TODO

A living list of upcoming work. Tick items off as they ship.

## In progress

- [x] Allow the user to cancel the current dictation session by pressing **Escape**
- [x] Add a **Metrics** section in the left navigation panel with a visualization of pipeline metrics collected per session
- [x] Persist the original input text and the corresponding output text as records in a history / audit log
- [x] Add a **History** section that surfaces those records grouped by date

## Next up

- [ ] Add per-record actions in History (re-copy final text, re-paste, delete)
- [ ] Add an "Export history" action (JSON / CSV)
- [ ] Add a "Clear history" action with confirmation
- [ ] Pin metrics retention window (e.g. last 30 days) and prune older entries
- [ ] Show metrics trends over time (sparkline / line chart) instead of just aggregate bars
- [ ] Surface a "Cancelled" outcome in the Metrics outcome breakdown
- [ ] Wire Escape cancellation to also abort an in-flight rewrite (currently it cancels recording only)
- [ ] Add unit tests for `metrics.ts` and `history.ts`

## Nice to have

- [ ] Search / filter on the History page (text, date range, style, level)
- [ ] Group History entries by app/bundle identifier in addition to date
- [ ] Tag entries with the active Style + Enhancement level for retroactive analysis
- [ ] Configurable hotkey for cancel (Escape is the default)
