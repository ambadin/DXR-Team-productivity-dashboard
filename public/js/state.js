// Single mutable UI state shared by all views.
export const state = {
  meta: null,
  team: null,
  selectedMonth: null,
  routeKey: null,
  filters: { q: '', type: '', pullInOnly: false },
  home: { q: '', status: 'all' },
  charts: [],
};
