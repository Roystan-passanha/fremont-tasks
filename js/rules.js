// Workflow rules for Fremont Tasks. Pure functions: no DOM, no storage.
// A project holds an ordered chain of steps. A step can only start once every
// step before it is done. The last step is always the PM final check.

export const ROLES = {
  admin: 'Admin',
  pm: 'Project manager',
  technician: 'Technician',
  delivery: 'Delivery',
};

export const FINAL_TITLE = 'PM final check';

export function todayStr(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return todayStr(new Date(y, m - 1, d + n));
}

export function fmtDate(dateStr) {
  if (!dateStr) return 'No date';
  const [y, m, d] = dateStr.split('-').map(Number);
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1];
  return `${d} ${mon}${y !== new Date().getFullYear() ? ' ' + y : ''}`;
}

export function jobNumber(n) {
  return 'FR-' + String(n).padStart(4, '0');
}

export function projectName(p) {
  return [p.number, p.vessel, p.title].filter(Boolean).join(' · ');
}

export function uid() {
  return Math.random().toString(36).slice(2, 10);
}

// ---------- state ----------

export function isFinal(step) {
  return step.kind === 'final';
}

export function currentIndex(p) {
  return p.steps.findIndex((s) => s.status !== 'done');
}

export function stepState(p, i) {
  const s = p.steps[i];
  if (s.status === 'done') return 'done';
  for (let j = 0; j < i; j++) if (p.steps[j].status !== 'done') return 'locked';
  return s.status === 'in-progress' ? 'in-progress' : 'ready';
}

export function isLate(step, today) {
  return step.status !== 'done' && !!step.due && step.due < today;
}

export function isClosed(p) {
  return p.steps.length > 0 && p.steps.every((s) => s.status === 'done');
}

// One label per project for cards and filters.
export function projectStatus(p, today) {
  if (isClosed(p)) return { key: 'closed', label: 'Closed' };
  const i = currentIndex(p);
  const s = p.steps[i];
  if (p.steps.some((x) => isLate(x, today))) return { key: 'late', label: 'Late' };
  if (isFinal(s)) return { key: 'pm-check', label: 'Waiting for PM check' };
  if (s.status === 'in-progress') return { key: 'active', label: 'In progress' };
  return { key: 'active', label: 'Waiting to start' };
}

// Counts for the progress pie. Late wins over other open states.
export function progress(p, today) {
  const c = { done: 0, inProgress: 0, waiting: 0, late: 0, total: p.steps.length };
  for (const s of p.steps) {
    if (s.status === 'done') c.done++;
    else if (isLate(s, today)) c.late++;
    else if (s.status === 'in-progress') c.inProgress++;
    else c.waiting++;
  }
  c.pct = c.total ? Math.round((c.done / c.total) * 100) : 0;
  return c;
}

// ---------- permissions ----------

export function isManager(user, p) {
  if (!user || user.status !== 'active') return false;
  return user.role === 'admin' || (user.role === 'pm' && p.pmId === user.id);
}

export function canCreateProject(user) {
  return !!user && user.status === 'active' && (user.role === 'admin' || user.role === 'pm');
}

export function canWorkOn(user, p, i) {
  if (!user || user.status !== 'active') return false;
  return p.steps[i].assigneeId === user.id || isManager(user, p);
}

// ---------- building a project ----------

export function newStep({ title, assigneeId, due, role }) {
  return {
    id: uid(),
    title: (title || '').trim(),
    assigneeId: assigneeId || '',
    role: role || '',
    due: due || '',
    status: 'todo',
    note: '',
    updates: [],
    subtasks: [],
    dateRequest: null,
    startedAt: null,
    doneAt: null,
  };
}

export function finalStep(pmId, due) {
  return { ...newStep({ title: FINAL_TITLE, assigneeId: pmId, due, role: 'pm' }), kind: 'final' };
}

// Checks the PM's form and returns { project } or { error }.
export function buildProject({ vessel, title, pmId, steps }, number, user, now) {
  vessel = (vessel || '').trim();
  title = (title || '').trim();
  if (!vessel) return { error: 'Add the vessel name.' };
  if (!title) return { error: 'Add what the job is, for example "Engine service".' };
  const rows = (steps || []).filter((s) => (s.title || '').trim() || s.assigneeId);
  if (!rows.length) return { error: 'Add at least one step.' };
  for (const [n, s] of rows.entries()) {
    if (!(s.title || '').trim()) return { error: `Step ${n + 1} needs a name.` };
    if (!s.assigneeId) return { error: `Pick who does step ${n + 1}.` };
    if (!s.due) return { error: `Step ${n + 1} needs a due date.` };
  }
  const built = rows.map((s) => newStep(s));
  const lastDue = rows.map((s) => s.due).sort().pop();
  built.push(finalStep(pmId, lastDue));
  const p = {
    number,
    vessel,
    title,
    pmId,
    createdBy: user.id,
    createdAt: now,
    steps: built,
    log: [],
  };
  p.name = projectName(p);
  log(p, user, now, `created the project with ${rows.length} step${rows.length > 1 ? 's' : ''}`);
  return { project: p };
}

function log(p, user, now, text) {
  p.log = p.log || [];
  p.log.unshift({ at: now, by: user.id, text });
  if (p.log.length > 200) p.log.length = 200;
}

// ---------- actions ----------
// Each takes the project (already a copy), changes it in place and returns an
// error message, or null when it worked.

function guard(p, i, user) {
  const s = p.steps[i];
  if (!s) return 'That step no longer exists.';
  if (!canWorkOn(user, p, i)) return 'Only the person on this step or the project manager can change it.';
  return null;
}

function open(p, i) {
  const st = stepState(p, i);
  if (st === 'locked') return 'This step starts when the step before it is done.';
  if (st === 'done') return 'This step is already done.';
  return null;
}

export function startStep(p, i, user, now) {
  const e = guard(p, i, user) || open(p, i);
  if (e) return e;
  const s = p.steps[i];
  if (s.status === 'in-progress') return 'Already started.';
  s.status = 'in-progress';
  s.startedAt = now;
  log(p, user, now, `started "${s.title}"`);
  return null;
}

export function postUpdate(p, i, user, text, now) {
  const e = guard(p, i, user);
  if (e) return e;
  text = (text || '').trim();
  if (!text) return 'Type what is happening first.';
  const s = p.steps[i];
  s.note = text;
  s.updates.unshift({ at: now, by: user.id, text });
  log(p, user, now, `updated "${s.title}": ${text}`);
  return null;
}

export function addSubtask(p, i, user, text, now) {
  const e = guard(p, i, user);
  if (e) return e;
  if (p.steps[i].status === 'done') return 'This step is already done.';
  text = (text || '').trim();
  if (!text) return 'Type the sub-task first.';
  const s = p.steps[i];
  s.subtasks.push({ id: uid(), text, done: false, by: user.id, at: now });
  log(p, user, now, `added sub-task "${text}" to "${s.title}"`);
  return null;
}

export function toggleSubtask(p, i, subId, user, now) {
  const e = guard(p, i, user);
  if (e) return e;
  const s = p.steps[i];
  if (s.status === 'done') return 'This step is already done.';
  const t = s.subtasks.find((x) => x.id === subId);
  if (!t) return 'That sub-task no longer exists.';
  t.done = !t.done;
  log(p, user, now, `${t.done ? 'ticked' : 'unticked'} sub-task "${t.text}"`);
  return null;
}

export function completeStep(p, i, user, now) {
  const e = guard(p, i, user) || open(p, i);
  if (e) return e;
  const s = p.steps[i];
  if (isFinal(s) && !isManager(user, p)) return 'Only the project manager can do the final check.';
  const left = s.subtasks.filter((t) => !t.done).length;
  if (left) return `Finish the ${left} open sub-task${left > 1 ? 's' : ''} first.`;
  s.status = 'done';
  if (!s.startedAt) s.startedAt = now;
  s.doneAt = now;
  if (s.dateRequest && s.dateRequest.state === 'pending') s.dateRequest.state = 'withdrawn';
  if (isFinal(s)) {
    p.closedAt = now;
    log(p, user, now, 'checked the work and closed the project');
  } else {
    log(p, user, now, `finished "${s.title}"`);
  }
  return null;
}

// The PM sends an earlier step back during the final check.
export function sendBack(p, i, user, note, now) {
  if (!isManager(user, p)) return 'Only the project manager can send work back.';
  const s = p.steps[i];
  if (!s || isFinal(s)) return 'Pick a step to send back.';
  if (s.status !== 'done') return 'That step is not done yet.';
  note = (note || '').trim();
  if (!note) return 'Say what needs fixing.';
  s.status = 'in-progress';
  s.doneAt = null;
  s.note = 'Sent back: ' + note;
  s.updates.unshift({ at: now, by: user.id, text: 'Sent back by PM: ' + note });
  p.closedAt = null;
  log(p, user, now, `sent "${s.title}" back: ${note}`);
  return null;
}

// Assignee asks for a new due date. One request per step.
export function requestDate(p, i, user, newDue, reason, now) {
  const s = p.steps[i];
  if (!s) return 'That step no longer exists.';
  if (s.assigneeId !== user.id) return 'Only the person on this step can ask for a new date.';
  if (s.status === 'done') return 'This step is already done.';
  if (s.dateRequest) return 'You have already used your one date change for this step. Ask the project manager.';
  reason = (reason || '').trim();
  if (!newDue) return 'Pick the new date.';
  if (newDue === s.due) return 'Pick a date different from the current one.';
  if (!reason) return 'Say why the date needs to change.';
  s.dateRequest = { newDue, oldDue: s.due, reason, by: user.id, at: now, state: 'pending' };
  log(p, user, now, `asked to move "${s.title}" to ${fmtDate(newDue)}: ${reason}`);
  return null;
}

export function decideDate(p, i, user, approve, now) {
  if (!isManager(user, p)) return 'Only the project manager can approve a date change.';
  const s = p.steps[i];
  const r = s && s.dateRequest;
  if (!r || r.state !== 'pending') return 'There is no date request waiting.';
  r.state = approve ? 'approved' : 'rejected';
  r.decidedBy = user.id;
  r.decidedAt = now;
  if (approve) s.due = r.newDue;
  log(p, user, now, `${approve ? 'approved' : 'rejected'} the new date for "${s.title}"`);
  return null;
}

export function setDue(p, i, user, due, now) {
  if (!isManager(user, p)) return 'Only the project manager can change dates directly.';
  const s = p.steps[i];
  if (!s) return 'That step no longer exists.';
  if (!due) return 'Pick a date.';
  if (s.status === 'done') return 'This step is already done.';
  const old = s.due;
  s.due = due;
  log(p, user, now, `changed the due date of "${s.title}" from ${old ? fmtDate(old) : 'none'} to ${fmtDate(due)}`);
  return null;
}

export function reassign(p, i, user, assigneeId, now, names = {}) {
  if (!isManager(user, p)) return 'Only the project manager can reassign a step.';
  const s = p.steps[i];
  if (!s || isFinal(s)) return 'This step cannot be reassigned.';
  if (s.status === 'done') return 'This step is already done.';
  if (!assigneeId) return 'Pick a person.';
  s.assigneeId = assigneeId;
  log(p, user, now, `gave "${s.title}" to ${names[assigneeId] || 'someone else'}`);
  return null;
}

// New steps go after the last finished step and before the final check.
export function addStep(p, user, fields, now) {
  if (!isManager(user, p)) return 'Only the project manager can add steps.';
  if (isClosed(p)) return 'This project is closed.';
  if (!(fields.title || '').trim()) return 'Name the step.';
  if (!fields.assigneeId) return 'Pick who does it.';
  if (!fields.due) return 'Pick a due date.';
  const s = newStep(fields);
  const at = p.steps.findIndex(isFinal);
  p.steps.splice(at < 0 ? p.steps.length : at, 0, s);
  log(p, user, now, `added step "${s.title}"`);
  return null;
}

export function moveStep(p, i, dir, user, now) {
  if (!isManager(user, p)) return 'Only the project manager can reorder steps.';
  const j = i + dir;
  const a = p.steps[i];
  const b = p.steps[j];
  if (!a || !b || isFinal(a) || isFinal(b)) return 'That step cannot move there.';
  if (a.status !== 'todo' || b.status !== 'todo') return 'Only steps that have not started can be moved.';
  p.steps[i] = b;
  p.steps[j] = a;
  log(p, user, now, `moved "${a.title}" ${dir < 0 ? 'up' : 'down'}`);
  return null;
}

export function removeStep(p, i, user, now) {
  if (!isManager(user, p)) return 'Only the project manager can remove steps.';
  const s = p.steps[i];
  if (!s || isFinal(s)) return 'The final check cannot be removed.';
  if (s.status !== 'todo') return 'Only steps that have not started can be removed.';
  p.steps.splice(i, 1);
  log(p, user, now, `removed step "${s.title}"`);
  return null;
}

// ---------- what needs me ----------

export function inbox(user, projects, users, today) {
  const items = [];
  if (!user || user.status !== 'active') return items;
  for (const p of projects) {
    if (isClosed(p)) continue;
    p.steps.forEach((s, i) => {
      const st = stepState(p, i);
      const mine = s.assigneeId === user.id;
      if (mine && st !== 'done' && st !== 'locked') {
        if (isFinal(s)) {
          items.push({ kind: 'check', p, i, urgent: isLate(s, today), text: 'All steps done. Check the work and close it.' });
        } else if (isLate(s, today)) {
          items.push({ kind: 'late', p, i, urgent: true, text: `Late since ${fmtDate(s.due)}. Update the status${s.dateRequest ? '' : ' or ask for a new date'}.` });
        } else if (st === 'ready') {
          items.push({ kind: 'ready', p, i, text: `Your turn. Due ${fmtDate(s.due)}.` });
        } else {
          items.push({ kind: 'doing', p, i, text: `In progress. Due ${fmtDate(s.due)}.` });
        }
      }
      if (isManager(user, p) && s.dateRequest && s.dateRequest.state === 'pending') {
        items.push({ kind: 'date', p, i, urgent: true, text: `New date asked: ${fmtDate(s.dateRequest.newDue)} (was ${fmtDate(s.dateRequest.oldDue)}).` });
      }
      if (isManager(user, p) && !mine && st !== 'done' && st !== 'locked' && isLate(s, today)) {
        items.push({ kind: 'watch', p, i, urgent: true, text: `Late since ${fmtDate(s.due)}.` });
      }
    });
  }
  if (user.role === 'admin') {
    const pending = users.filter((u) => u.status === 'pending').length;
    if (pending) items.unshift({ kind: 'people', urgent: true, text: `${pending} new sign-up${pending > 1 ? 's' : ''} waiting for approval.` });
  }
  const order = { people: 0, date: 1, late: 2, check: 3, watch: 4, ready: 5, doing: 6 };
  return items.sort((a, b) => order[a.kind] - order[b.kind]);
}

// ---------- search ----------

export function matches(p, q, users) {
  q = (q || '').trim().toLowerCase();
  if (!q) return true;
  const names = p.steps.map((s) => (users.find((u) => u.id === s.assigneeId) || {}).name || '');
  const pm = (users.find((u) => u.id === p.pmId) || {}).name || '';
  const hay = [p.number, p.vessel, p.title, pm, ...names, ...p.steps.map((s) => s.title)].join(' ').toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}
