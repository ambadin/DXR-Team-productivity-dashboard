const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const sum = (...vals) => vals.reduce((a, v) => a + (v || 0), 0);
const ratio = (a, b) => (b ? a / b : null);

function countBy(items, fn) {
  const out = {};
  for (const i of items) {
    const k = fn(i);
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}

const EMPTY_STATUSES = ['not_submitted', 'not_connected'];

// Derives completion ratios and the work-item summary from a month record's counts and items.
function finalizeRecord(rec) {
  const s = rec.stories, f = rec.features;
  rec.metrics = {
    storyCompletion: ratio(s.done, s.planned),
    featureCompletion: ratio(f.done, f.planned),
    storyDeliveredVsPlan: ratio(sum(s.done, s.pullIn), s.planned),
    featureDeliveredVsPlan: ratio(sum(f.done, f.pullIn), f.planned),
    pullInTotal: EMPTY_STATUSES.includes(rec.status) || (s.pullIn === null && f.pullIn === null) ? null : sum(s.pullIn, f.pullIn),
  };
  rec.itemSummary = {
    byState: countBy(rec.items, (i) => i.state),
    byType: countBy(rec.items, (i) => i.type),
    total: rec.items.length,
  };
  return rec;
}

module.exports = { MONTHS, sum, ratio, countBy, finalizeRecord };
