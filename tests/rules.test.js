import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../js/rules.js';
import { sampleProjects, sampleUsers } from '../js/sample.js';
import { localStore } from '../js/store.js';

const U = Object.fromEntries(sampleUsers.map((u) => [u.id.slice(2), u]));
const T = '2026-12-20';
const now = 1000;

function make(steps = [['Inspect', 'ahmed', '2026-12-21'], ['Deliver', 'imran', '2026-12-22']]) {
  const res = R.buildProject({
    vessel: 'MV Test', title: 'Pump job', pmId: U.sara.id,
    steps: steps.map(([title, who, due]) => ({ title, assigneeId: U[who].id, due })),
  }, R.jobNumber(7), U.sara, now);
  assert.ok(res.project, res.error);
  return res.project;
}

test('builds a project with a PM final check at the end', () => {
  const p = make();
  assert.equal(p.name, 'FR-0007 · MV Test · Pump job');
  assert.equal(p.steps.length, 3);
  assert.equal(p.steps[2].kind, 'final');
  assert.equal(p.steps[2].assigneeId, U.sara.id);
  assert.equal(p.steps[2].due, '2026-12-22');
  assert.match(R.buildProject({ vessel: '', title: 'x', steps: [] }, 'FR', U.sara, 1).error, /vessel/);
  assert.match(R.buildProject({ vessel: 'v', title: 'x', steps: [{ title: 'a', assigneeId: U.ahmed.id }] }, 'FR', U.sara, 1).error, /due date/);
});

test('the next step stays locked until the one before is done', () => {
  const p = make();
  assert.equal(R.stepState(p, 0), 'ready');
  assert.equal(R.stepState(p, 1), 'locked');
  assert.match(R.startStep(p, 1, U.imran, now), /starts when the step before/);
  assert.equal(R.startStep(p, 0, U.ahmed, now), null);
  assert.equal(R.stepState(p, 0), 'in-progress');
  assert.equal(R.completeStep(p, 0, U.ahmed, now), null);
  assert.equal(R.stepState(p, 1), 'ready');
});

test('only the assignee or the PM can work on a step', () => {
  const p = make();
  assert.match(R.startStep(p, 0, U.joseph, now), /Only the person/);
  assert.match(R.startStep(p, 0, U.rahul, now), /Only the person/); // another PM's project
  assert.equal(R.startStep(p, 0, U.sara, now), null);
  assert.equal(R.postUpdate(p, 0, U.ahmed, 'Waiting for parts', now), null);
  assert.equal(p.steps[0].note, 'Waiting for parts');
});

test('open sub-tasks block marking a step done', () => {
  const p = make();
  R.addSubtask(p, 0, U.ahmed, 'Order gasket', now);
  assert.match(R.completeStep(p, 0, U.ahmed, now), /1 open sub-task/);
  R.toggleSubtask(p, 0, p.steps[0].subtasks[0].id, U.ahmed, now);
  assert.equal(R.completeStep(p, 0, U.ahmed, now), null);
});

test('one date request per step, and the PM decides', () => {
  const p = make();
  assert.match(R.requestDate(p, 0, U.sara, '2026-12-25', 'x', now), /Only the person/);
  assert.match(R.requestDate(p, 0, U.ahmed, '2026-12-25', '', now), /why/);
  assert.equal(R.requestDate(p, 0, U.ahmed, '2026-12-25', 'Supplier late', now), null);
  assert.equal(p.steps[0].due, '2026-12-21');
  assert.match(R.decideDate(p, 0, U.ahmed, true, now), /Only the project manager/);
  assert.equal(R.decideDate(p, 0, U.sara, true, now), null);
  assert.equal(p.steps[0].due, '2026-12-25');
  assert.match(R.requestDate(p, 0, U.ahmed, '2026-12-27', 'Again', now), /already used/);
  assert.equal(R.setDue(p, 0, U.sara, '2026-12-28', now), null);
});

test('late steps show up for the person and the PM', () => {
  const p = make([['Inspect', 'ahmed', '2026-12-18'], ['Deliver', 'imran', '2026-12-22']]);
  p.id = 'x';
  assert.equal(R.projectStatus(p, T).key, 'late');
  const c = R.progress(p, T);
  assert.deepEqual([c.done, c.late, c.waiting, c.total], [0, 1, 2, 3]);
  assert.equal(R.inbox(U.ahmed, [p], sampleUsers, T)[0].kind, 'late');
  assert.ok(R.inbox(U.sara, [p], sampleUsers, T).some((x) => x.kind === 'watch'));
  assert.equal(R.inbox(U.imran, [p], sampleUsers, T).length, 0);
});

test('PM final check closes the project, and can send a step back', () => {
  const p = make();
  R.completeStep(p, 0, U.ahmed, now);
  R.completeStep(p, 1, U.imran, now);
  assert.equal(R.projectStatus(p, T).key, 'pm-check');
  assert.equal(R.inbox(U.sara, [p], sampleUsers, T)[0].kind, 'check');
  assert.match(R.sendBack(p, 0, U.sara, '', now), /needs fixing/);
  assert.equal(R.sendBack(p, 1, U.sara, 'Wrong parts delivered', now), null);
  assert.equal(R.stepState(p, 2), 'locked');
  R.completeStep(p, 1, U.imran, now);
  assert.equal(R.completeStep(p, 2, U.sara, now), null);
  assert.ok(R.isClosed(p));
  assert.equal(R.projectStatus(p, T).key, 'closed');
  assert.equal(R.progress(p, T).pct, 100);
});

test('PM can add, move and remove steps that have not started', () => {
  const p = make();
  assert.equal(R.addStep(p, U.sara, { title: 'Test run', assigneeId: U.joseph.id, due: '2026-12-23' }, now), null);
  assert.equal(p.steps[2].title, 'Test run');
  assert.ok(R.isFinal(p.steps[3]));
  assert.equal(R.moveStep(p, 2, -1, U.sara, now), null);
  assert.equal(p.steps[1].title, 'Test run');
  assert.match(R.moveStep(p, 2, 1, U.sara, now), /cannot move/);
  R.startStep(p, 0, U.ahmed, now);
  assert.match(R.moveStep(p, 1, -1, U.sara, now), /not started/);
  assert.equal(R.removeStep(p, 1, U.sara, now), null);
  assert.match(R.removeStep(p, 2, U.sara, now), /final check/);
});

test('search finds by vessel, number, person and step', () => {
  const ps = sampleProjects(Date.UTC(2026, 11, 20, 8));
  const find = (q) => ps.filter((p) => R.matches(p, q, sampleUsers)).map((p) => p.number);
  assert.deepEqual(find('ocean star'), ['FR-0141', 'FR-0146']);
  assert.deepEqual(find('FR-0143'), ['FR-0143']);
  assert.ok(find('vikram').includes('FR-0142'));
  assert.deepEqual(find('gulf impeller'), []);
});

test('demo store: sign up waits for approval, mutate and numbering work', async () => {
  const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const S = await localStore({ storage: mem(), session: mem() });
  assert.equal(await S.signIn('sara@demo.test', 'nope'), 'Wrong email or password.');
  assert.equal(await S.signIn('SARA@demo.test', 'demo123'), null);
  assert.equal(S.me().name, 'Sara Khan');
  assert.equal(S.me().pw, undefined);
  const res = await S.createProject((n) => R.buildProject({ vessel: 'MV New', title: 'Job', pmId: S.me().id, steps: [{ title: 'A', assigneeId: U.ahmed.id, due: '2026-12-30' }] }, n, S.me(), 1));
  assert.ok(res.id);
  assert.equal(S.projects()[0].number, 'FR-0147');
  assert.match(await S.mutate(res.id, (p) => R.completeStep(p, 1, S.me(), 2)), /starts when/);
  await S.signOut();
  assert.equal(await S.signUp('New Person', 'new@x.com', 'secret1'), null);
  assert.equal(S.me().status, 'pending');
  assert.match(await S.signUp('Again', 'new@x.com', 'secret1'), /already/);
});
