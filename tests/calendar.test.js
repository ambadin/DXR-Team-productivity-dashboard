const test = require('node:test');
const assert = require('node:assert/strict');
const { planGroups } = require('../server/tfs/source');

const d = (s) => new Date(`${s}T00:00:00Z`);
const sprint = (name, start, finish) => ({ name, start: d(start), finish: d(finish) });

// Two-week sprints, contiguous, as in the real TFS calendar.
const sprints = [
  sprint('PI-29 Iteration 1', '2026-09-15', '2026-09-28'),
  sprint('PI-29 Iteration 2', '2026-09-29', '2026-10-12'),
  sprint('PI-29 Iteration 3', '2026-10-13', '2026-10-26'),
  sprint('PI-29 Iteration 4', '2026-10-27', '2026-11-09'),
  sprint('PI-29 Iteration 5', '2026-11-10', '2026-11-23'),
  sprint('PI-29 Iteration IP', '2026-11-24', '2026-12-07'),
  sprint('PI-30 Iteration 1', '2026-12-08', '2026-12-21'),
  sprint('PI-30 Iteration 2', '2026-12-22', '2027-01-04'),
  sprint('PI-30 Iteration 3', '2027-01-05', '2027-01-18'),
];
const pinned = { groups: { '2026-10': ['PI-29 Iteration 2', 'PI-29 Iteration 3'], '2026-11': ['PI-29 Iteration 4', 'PI-29 Iteration 5'] }, auto: true };
const names = (g) => g.sprints.join(' + ');

test('pinned months are kept and the following sprints are grouped in pairs automatically', () => {
  const groups = planGroups(sprints, pinned);
  assert.deepEqual(groups.map((g) => g.key), ['2026-10', '2026-11', '2026-12', '2027-01']);
  assert.equal(names(groups[0]), 'PI-29 Iteration 2 + PI-29 Iteration 3');
  assert.equal(names(groups[2]), 'PI-29 Iteration IP + PI-30 Iteration 1');
  assert.equal(names(groups[3]), 'PI-30 Iteration 2 + PI-30 Iteration 3');
});

test('sprints before the pinned months (e.g. September) are not pulled into the calendar', () => {
  const all = planGroups(sprints, pinned).flatMap((g) => g.sprints);
  assert.ok(!all.includes('PI-29 Iteration 1'));
});

test('a half-filled next pair keeps the same month name once its second sprint appears', () => {
  const partial = planGroups(sprints.slice(0, 6), pinned);
  const full = planGroups(sprints.slice(0, 7), pinned);
  assert.equal(partial[2].key, '2026-12');
  assert.equal(full[2].key, '2026-12');
  assert.equal(partial[2].sprints.length, 1);
  assert.equal(full[2].sprints.length, 2);
});

test('auto: false limits the calendar to the pinned months', () => {
  assert.deepEqual(planGroups(sprints, { ...pinned, auto: false }).map((g) => g.key), ['2026-10', '2026-11']);
});

test('without pinned months, grouping starts at autoFrom', () => {
  const groups = planGroups(sprints, { groups: null, auto: true }, { autoFrom: d('2026-09-29') });
  assert.equal(groups[0].sprints[0], 'PI-29 Iteration 2');
  assert.equal(groups.length, 4);
});

test('colliding automatic month names move to the next free month', () => {
  const dup = { groups: { '2026-12': ['PI-29 Iteration 2', 'PI-29 Iteration 3'] }, auto: true };
  const keys = planGroups(sprints, dup).map((g) => g.key);
  assert.equal(new Set(keys).size, keys.length);
});
