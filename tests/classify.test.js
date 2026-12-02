const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRecord } = require('../server/tfs/source');

const DAY = 86400000;
const start = new Date('2026-09-29T00:00:00Z');
const end = new Date('2026-10-26T00:00:00Z');
const group = {
  key: '2026-10', label: 'October 2026', short: 'Oct', start, end, endExclusive: new Date(end.getTime() + DAY),
  sprints: ['PI-29 Iteration 2', 'PI-29 Iteration 3'],
  paths: ['DXR\\P\\PI-29 Iteration 2', 'DXR\\P\\PI-29 Iteration 3'],
};
const iterStart = new Map([
  ['DXR\\P\\PI-29 Iteration 2', new Date('2026-09-29')],
  ['DXR\\P\\PI-29 Iteration 3', new Date('2026-10-13')],
  ['DXR\\P\\PI-29 Iteration 4', new Date('2026-10-27')],
]);
const now = new Date('2026-12-02T00:00:00Z');

let nextId = 1;
const wi = (over = {}) => ({
  id: nextId++,
  fields: {
    'System.WorkItemType': 'Story', 'System.State': 'New', 'System.Tags': '', 'System.Title': 't',
    'System.IterationPath': 'DXR\\P\\PI-29 Iteration 2',
    ...over,
  },
});
const done = (closed, extra = {}) => wi({ 'System.State': 'Done', 'Microsoft.VSTS.Common.ClosedDate': closed, ...extra });

function run(items, baseline = items.map((i) => i.id)) {
  return buildRecord({}, group, now, [], new Set(baseline), items, iterStart);
}
const scopeOf = (rec, id) => rec.items.find((i) => i.id === id).scope;

test('baseline items are planned; only Done ones count as completed', () => {
  const rec = run([done('2026-10-05T00:00:00Z'), wi()]);
  assert.deepEqual(rec.stories, { planned: 2, done: 1, pullIn: 0 });
  assert.equal(rec.status, 'submitted');
});

test('Features and Stories are counted separately; Tasks and Removed items are ignored', () => {
  const rec = run([wi({ 'System.WorkItemType': 'Feature' }), wi({ 'System.WorkItemType': 'Task' }), wi({ 'System.State': 'Removed' })]);
  assert.equal(rec.features.planned, 1);
  assert.equal(rec.stories.planned, 0);
  assert.equal(rec.items.length, 1);
});

test("pull-in requires the month's own tag (any spelling) and completion", () => {
  const items = ['Unplanned-Pull-In-Oct26', 'pull-in-Oct-26', 'PULL-IN-OCT26'].map((t) => done('2026-10-10T00:00:00Z', { 'System.Tags': t }));
  const rec = run(items, []);
  assert.equal(rec.stories.pullIn, 3);
  assert.equal(rec.stories.planned, 0);
});

test("other months' tags, untagged additions and unfinished tagged items are not pull-ins", () => {
  const wrongMonth = done('2026-10-10T00:00:00Z', { 'System.Tags': 'pull-in-nov26' });
  const untagged = done('2026-10-10T00:00:00Z');
  const unfinished = wi({ 'System.Tags': 'pull-in-oct26' });
  const rec = run([wrongMonth, untagged, unfinished], []);
  assert.equal(rec.stories.pullIn, 0);
  for (const i of [wrongMonth, untagged, unfinished]) assert.equal(scopeOf(rec, i.id), 'added');
});

test('a planned item moved to a later month is carried over, not credited as done', () => {
  const moved = done('2026-11-17T00:00:00Z', { 'System.IterationPath': 'DXR\\P\\PI-29 Iteration 4' });
  const rec = run([moved]);
  assert.deepEqual(rec.stories, { planned: 1, done: 0, pullIn: 0 });
  assert.equal(rec.items[0].movedTo, 'PI-29 Iteration 4');
});

test('a planned item closed within the period still counts even if it was later moved', () => {
  const moved = done('2026-10-20T00:00:00Z', { 'System.IterationPath': 'DXR\\P\\PI-29 Iteration 4' });
  assert.equal(run([moved]).stories.done, 1);
});

test('planned items closed after the period (but not moved) count as done and are noted', () => {
  const rec = run([done('2026-11-05T00:00:00Z')]);
  assert.equal(rec.stories.done, 1);
  assert.ok(rec.notes.some((n) => /closed in TFS after 2026-10-26/.test(n)));
});

test('a pull-in tag on a baseline item moves it out of the plan', () => {
  const rec = run([done('2026-10-10T00:00:00Z', { 'System.Tags': 'pull-in-oct26' })]);
  assert.deepEqual(rec.stories, { planned: 0, done: 0, pullIn: 1 });
});

test('status: no plan but work present is partial; nothing at all is not_submitted', () => {
  assert.equal(run([done('2026-10-10T00:00:00Z')], []).status, 'partial');
  const empty = run([]);
  assert.equal(empty.status, 'not_submitted');
  assert.equal(empty.stories.planned, null);
});
