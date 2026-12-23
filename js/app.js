import { firebaseConfig } from './config.js';
import { createStore } from './store.js';
import * as R from './rules.js';
import { DEMO_PASSWORD } from './sample.js';

const $app = document.getElementById('app');
let S;

const ui = {
  q: '',
  filter: 'open',
  authTab: 'in',
  authErr: '',
  busy: false,
  modal: null,     // 'new'
  draft: null,     // new project form
  keep: {},        // typed text that survives re-renders, by element id
  open: {},        // which <details> are open
  toast: null,
};

// ---------------------------------------------------------------- helpers

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'value') value = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'checked' || k === 'disabled' || k === 'open') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  if (el.id && ui.keep[el.id] != null && value == null && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) value = ui.keep[el.id];
  if (value != null) el.value = value;
  return el;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const today = () => R.todayStr();
const me = () => S.me();
const users = () => S.users();
const userName = (id) => (users().find((u) => u.id === id) || {}).name || 'Unassigned';
const firstName = (id) => userName(id).split(' ')[0];
const activeUsers = () => users().filter((u) => u.status === 'active');

function fmtTime(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 20) return `${Math.round(mins / 60)} h ago`;
  return `${R.fmtDate(R.todayStr(d))}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function toast(text, bad) {
  ui.toast = { text, bad, at: Date.now() };
  render();
  const at = ui.toast.at;
  setTimeout(() => { if (ui.toast && ui.toast.at === at) { ui.toast = null; render(); } }, bad ? 5000 : 2600);
}

function clearKeep(...ids) { ids.forEach((id) => delete ui.keep[id]); }

function route() {
  const hsh = location.hash.replace(/^#\/?/, '');
  const [a, b] = hsh.split('/');
  if (a === 'p' && b) return { view: 'project', id: b };
  if (a === 'work') return { view: 'work' };
  if (a === 'people') return { view: 'people' };
  return { view: 'projects' };
}
const go = (hash) => { location.hash = hash; };

// Run a rule on one step of a project, found by step id so reorders can't hit the wrong step.
async function act(pid, sid, fn, okMsg, clear = []) {
  const err = await S.mutate(pid, (p) => {
    const i = p.steps.findIndex((s) => s.id === sid);
    if (i < 0) return 'That step no longer exists.';
    return fn(p, i, me(), Date.now());
  });
  if (!err) clearKeep(...clear);
  toast(err || okMsg, !!err);
}

// ---------------------------------------------------------------- pieces

const COLORS = { done: '#2e9e5b', inProgress: '#2f6fd6', waiting: '#b4bdc9', late: '#d64545' };

function donut(c, size = 64) {
  const r = 15.915; // circumference 100
  let off = 25;
  const segs = ['done', 'inProgress', 'late', 'waiting'].map((k) => {
    const v = c.total ? (c[k] / c.total) * 100 : 0;
    if (!v) return '';
    const s = `<circle r="${r}" cx="21" cy="21" fill="none" stroke="${COLORS[k]}" stroke-width="6" stroke-dasharray="${v} ${100 - v}" stroke-dashoffset="${off}"/>`;
    off -= v;
    return s;
  }).join('');
  const label = `${c.done} of ${c.total} steps done, ${c.inProgress} in progress, ${c.late} late, ${c.waiting} waiting`;
  return h('div', { class: 'donut', style: `width:${size}px;height:${size}px`, role: 'img', 'aria-label': label, title: label,
    html: `<svg viewBox="0 0 42 42" width="${size}" height="${size}"><circle r="${r}" cx="21" cy="21" fill="none" stroke="var(--track)" stroke-width="6"/>${segs}</svg><span>${c.pct}%</span>` });
}

function legend(c) {
  return h('ul', { class: 'legend' },
    [['done', 'Done'], ['inProgress', 'In progress'], ['late', 'Late'], ['waiting', 'Waiting']].map(([k, t]) =>
      h('li', null, h('i', { style: `background:${COLORS[k]}` }), `${t} `, h('b', null, c[k]))));
}

const STATE_LABEL = { locked: 'Locked', ready: 'Ready to start', 'in-progress': 'In progress', done: 'Done' };

function chip(text, kind) { return h('span', { class: 'chip chip-' + kind }, text); }

function statusChip(st) { return chip(st.label, st.key); }

// ---------------------------------------------------------------- auth

function viewAuth() {
  const u = me();
  if (u && u.status === 'pending') {
    return h('div', { class: 'auth' }, h('div', { class: 'auth-card' }, brand(),
      h('h1', null, 'Waiting for approval'),
      h('p', null, `Thanks ${u.name.split(' ')[0]}. The admin needs to approve your account and give you a role before you can see projects.`),
      S.mode === 'demo' ? h('p', { class: 'muted' }, 'Demo: sign out, sign in as Office Admin and approve yourself under People.') : null,
      h('button', { class: 'btn', onclick: () => S.signOut() }, 'Sign out')));
  }
  if (u && u.status !== 'active') {
    return h('div', { class: 'auth' }, h('div', { class: 'auth-card' }, brand(),
      h('h1', null, 'Account switched off'), h('p', null, 'Ask the admin to switch it back on.'),
      h('button', { class: 'btn', onclick: () => S.signOut() }, 'Sign out')));
  }
  const signIn = ui.authTab === 'in';
  const submit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    ui.busy = true; ui.authErr = ''; render();
    const err = signIn ? await S.signIn(f.get('email'), f.get('password')) : await S.signUp(f.get('name'), f.get('email'), f.get('password'));
    ui.busy = false; ui.authErr = err || '';
    if (!err) { clearKeep('a-name', 'a-email', 'a-pw'); ui.authTab = 'in'; }
    render();
  };
  return h('div', { class: 'auth' },
    h('div', { class: 'auth-card' }, brand(),
      h('p', { class: 'muted' }, 'Projects, steps and hand-offs for vessel service jobs.'),
      h('div', { class: 'tabs', role: 'tablist' },
        h('button', { role: 'tab', 'aria-selected': String(signIn), class: signIn ? 'on' : '', onclick: () => { ui.authTab = 'in'; ui.authErr = ''; render(); } }, 'Sign in'),
        h('button', { role: 'tab', 'aria-selected': String(!signIn), class: !signIn ? 'on' : '', onclick: () => { ui.authTab = 'up'; ui.authErr = ''; render(); } }, 'Create account')),
      h('form', { onsubmit: submit, class: 'stack' },
        !signIn ? h('label', null, 'Full name', h('input', { id: 'a-name', name: 'name', autocomplete: 'name', required: true })) : null,
        h('label', null, 'Email', h('input', { id: 'a-email', name: 'email', type: 'email', autocomplete: 'email', required: true })),
        h('label', null, 'Password', h('input', { id: 'a-pw', name: 'password', type: 'password', autocomplete: signIn ? 'current-password' : 'new-password', required: true, minlength: 6 })),
        ui.authErr ? h('p', { class: 'err', role: 'alert' }, ui.authErr) : null,
        h('button', { class: 'btn primary', type: 'submit', disabled: ui.busy }, ui.busy ? 'Please wait…' : signIn ? 'Sign in' : 'Create account'),
        !signIn ? h('p', { class: 'muted small' }, 'New accounts wait for the admin to approve them and set your role.') : null),
      S.mode === 'demo' ? demoPicker() : null),
    footer());
}

function demoPicker() {
  const list = S.demoUsers();
  return h('div', { class: 'demo-pick' },
    h('h2', null, 'Demo: sign in as'),
    h('p', { class: 'muted small' }, `Open a second tab as someone else to watch hand-offs happen live. Typed password for every demo account: ${DEMO_PASSWORD}`),
    h('div', { class: 'pick-grid' }, list.map((u) =>
      h('button', { class: 'pick', onclick: () => S.quickSignIn(u.id) },
        h('b', null, u.name), h('span', null, R.ROLES[u.role] || u.role)))));
}

function brand() {
  return h('div', { class: 'brand' }, h('span', { class: 'logo', 'aria-hidden': 'true' }), h('span', null, 'Fremont ', h('b', null, 'Tasks')));
}

function footer() {
  return h('footer', { class: 'foot' }, 'Concept tool built by Roystan Passanha. Not an official Fremont system. ',
    S.mode === 'demo' ? 'Demo mode: sample data stays in this browser.' : '');
}

// ---------------------------------------------------------------- shell

function shell(main) {
  const u = me();
  const r = route();
  const items = R.inbox(u, S.projects(), users(), today());
  const nav = (hash, label, view, badge) => h('a', { href: hash, class: r.view === view ? 'on' : '', 'aria-current': r.view === view ? 'page' : null },
    label, badge ? h('span', { class: 'badge', 'aria-label': `${badge} items` }, badge) : null);
  return h('div', { class: 'shell' },
    S.mode === 'demo' ? h('div', { class: 'demo-bar' }, 'Demo mode with made-up data. Changes stay in this browser. ',
      h('button', { class: 'linkish', onclick: async () => { if (confirm('Put the sample data back? Your demo changes will be lost.')) { await S.resetDemo(); go('#/'); } } }, 'Reset demo')) : null,
    h('header', { class: 'top' },
      h('a', { href: '#/', class: 'brand-link' }, brand()),
      h('nav', null,
        nav('#/', 'Projects', 'projects'),
        nav('#/work', 'My work', 'work', items.length),
        u.role === 'admin' ? nav('#/people', 'People', 'people', users().filter((x) => x.status === 'pending').length) : null),
      h('div', { class: 'who' },
        h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(u.name)),
        h('span', { class: 'who-text' }, h('b', null, u.name), h('small', null, R.ROLES[u.role] || u.role)),
        h('button', { class: 'btn ghost small', onclick: () => S.signOut() }, 'Sign out'))),
    h('main', { class: 'main' }, main),
    footer(),
    ui.modal === 'new' ? newProjectModal() : null,
    ui.toast ? h('div', { class: 'toast' + (ui.toast.bad ? ' bad' : ''), role: ui.toast.bad ? 'alert' : 'status' }, ui.toast.text) : null);
}

function initials(name) {
  return (name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}

// ---------------------------------------------------------------- projects list

const FILTERS = [
  ['open', 'Open'], ['mine', 'Mine'], ['late', 'Late'], ['pm-check', 'PM check'], ['closed', 'Closed'], ['all', 'All'],
];

function inFilter(p, f, u, t) {
  const st = R.projectStatus(p, t).key;
  if (f === 'all') return true;
  if (f === 'closed') return st === 'closed';
  if (f === 'open') return st !== 'closed';
  if (f === 'late') return st === 'late';
  if (f === 'pm-check') return st === 'pm-check';
  if (f === 'mine') return st !== 'closed' && (p.pmId === u.id || p.steps.some((s) => s.assigneeId === u.id));
  return true;
}

function viewProjects() {
  const u = me();
  const t = today();
  const all = S.projects();
  const count = (f) => all.filter((p) => inFilter(p, f, u, t)).length;
  const list = all.filter((p) => inFilter(p, ui.filter, u, t) && R.matches(p, ui.q, users()));
  const tile = (f, label, kind) => h('button', { class: 'tile tile-' + kind + (ui.filter === f ? ' on' : ''), onclick: () => { ui.filter = f; render(); } },
    h('b', null, count(f)), h('span', null, label));
  return [
    h('div', { class: 'page-head' },
      h('h1', null, 'Projects'),
      R.canCreateProject(u) ? h('button', { class: 'btn primary', onclick: openNew }, '+ New project') : null),
    h('div', { class: 'tiles' },
      tile('open', 'Open', 'open'), tile('late', 'Late', 'late'), tile('pm-check', 'Waiting for PM check', 'check'), tile('closed', 'Closed', 'closed')),
    h('div', { class: 'filter-row' },
      h('input', { id: 'q', type: 'search', class: 'search', placeholder: 'Search vessel, job number, person or step', 'aria-label': 'Search projects', value: ui.q,
        oninput: (e) => { ui.q = e.target.value; render(); } }),
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter' }, FILTERS.map(([f, label]) =>
        h('button', { class: 'fchip' + (ui.filter === f ? ' on' : ''), 'aria-pressed': String(ui.filter === f), onclick: () => { ui.filter = f; render(); } }, label)))),
    list.length ? h('div', { class: 'grid' }, list.map((p) => card(p, t)))
      : h('div', { class: 'empty' }, all.length ? 'No projects match. Try another filter or search.' : 'No projects yet.'),
  ];
}

function card(p, t) {
  const st = R.projectStatus(p, t);
  const c = R.progress(p, t);
  const i = R.currentIndex(p);
  const s = p.steps[i];
  return h('a', { href: '#/p/' + p.id, class: 'card card-' + st.key },
    h('div', { class: 'card-top' }, h('span', { class: 'num' }, p.number), statusChip(st)),
    h('div', { class: 'card-body' },
      donut(c, 62),
      h('div', { class: 'card-text' },
        h('h3', null, p.vessel),
        h('p', null, p.title),
        h('small', { class: 'muted' }, `PM: ${userName(p.pmId)}`))),
    h('div', { class: 'card-now' + (s && R.isLate(s, t) ? ' late' : '') },
      s ? [h('span', { class: 'now-label' }, 'Now'), ` ${s.title} · ${firstName(s.assigneeId)} · due ${R.fmtDate(s.due)}`]
        : `Closed ${fmtTime(p.closedAt)}`));
}

// ---------------------------------------------------------------- new project

function openNew() {
  const u = me();
  const pm = u.role === 'pm' ? u.id : (activeUsers().find((x) => x.role === 'pm') || u).id;
  ui.draft = { vessel: '', title: '', pmId: pm, steps: [
    { title: '', assigneeId: '', due: R.addDays(today(), 2) },
    { title: '', assigneeId: '', due: R.addDays(today(), 4) },
  ] };
  ui.modal = 'new';
  ui.draftErr = '';
  render();
  setTimeout(() => document.getElementById('n-vessel')?.focus(), 0);
}

function personSelect(id, value, onchange, roles) {
  const groups = Object.entries(R.ROLES).filter(([k]) => !roles || roles.includes(k));
  return h('select', { id, onchange, value: value || '', 'aria-label': 'Person' },
    h('option', { value: '' }, 'Pick person'),
    groups.map(([k, label]) => {
      const people = activeUsers().filter((x) => x.role === k);
      return people.length ? h('optgroup', { label }, people.map((x) => h('option', { value: x.id, selected: x.id === value }, x.name))) : null;
    }));
}

function newProjectModal() {
  const d = ui.draft;
  const u = me();
  const vessels = [...new Set(S.projects().map((p) => p.vessel))].sort();
  const close = () => { ui.modal = null; ui.draft = null; render(); };
  const save = async (e) => {
    e.preventDefault();
    const res = await S.createProject((n) => R.buildProject(d, n, u, Date.now()));
    if (res.error) { ui.draftErr = res.error; render(); return; }
    ui.modal = null; ui.draft = null;
    toast('Project created. The first person can start now.');
    go('#/p/' + res.id);
  };
  const preview = [d.vessel.trim() || 'Vessel', d.title.trim() || 'Job'].join(' · ');
  return h('div', { class: 'overlay', onclick: (e) => { if (e.target === e.currentTarget) close(); } },
    h('form', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'new-title', onsubmit: save,
      onkeydown: (e) => { if (e.key === 'Escape') close(); } },
      h('div', { class: 'modal-head' }, h('h2', { id: 'new-title' }, 'New project'),
        h('button', { type: 'button', class: 'btn ghost small', onclick: close, 'aria-label': 'Close' }, '✕')),
      h('div', { class: 'two' },
        h('label', null, 'Vessel', h('input', { id: 'n-vessel', list: 'vessels', value: d.vessel, placeholder: 'MV Ocean Star', autocomplete: 'off',
          oninput: (e) => { d.vessel = e.target.value; updatePreview(); } }), h('datalist', { id: 'vessels' }, vessels.map((v) => h('option', { value: v })))),
        h('label', null, 'Job', h('input', { id: 'n-title', value: d.title, placeholder: 'Engine service',
          oninput: (e) => { d.title = e.target.value; updatePreview(); } }))),
      u.role === 'admin' ? h('label', null, 'Project manager', personSelect('n-pm', d.pmId, (e) => { d.pmId = e.target.value; }, ['pm', 'admin'])) : null,
      h('p', { class: 'preview' }, 'Saved as ', h('b', { id: 'n-preview' }, 'FR-#### · ' + preview), h('small', { class: 'muted' }, ' (the number is given when you save)')),
      h('h3', null, 'Steps in order'),
      h('p', { class: 'muted small' }, 'Each step unlocks when the one before it is done. A PM final check is added at the end for you.'),
      h('ol', { class: 'step-rows' }, d.steps.map((s, n) =>
        h('li', null,
          h('input', { id: `n-s${n}-t`, value: s.title, placeholder: n === 0 ? 'e.g. Inspect and list parts' : n === 1 ? 'e.g. Deliver spares to vessel' : 'Step name', 'aria-label': `Step ${n + 1} name`,
            oninput: (e) => { s.title = e.target.value; } }),
          personSelect(`n-s${n}-p`, s.assigneeId, (e) => { s.assigneeId = e.target.value; }),
          h('input', { id: `n-s${n}-d`, type: 'date', value: s.due, 'aria-label': `Step ${n + 1} due date`, oninput: (e) => { s.due = e.target.value; } }),
          h('span', { class: 'row-btns' },
            h('button', { type: 'button', class: 'icon-btn', title: 'Move up', 'aria-label': `Move step ${n + 1} up`, disabled: n === 0, onclick: () => { [d.steps[n - 1], d.steps[n]] = [d.steps[n], d.steps[n - 1]]; resetDraftKeep(); render(); } }, '↑'),
            h('button', { type: 'button', class: 'icon-btn', title: 'Remove', 'aria-label': `Remove step ${n + 1}`, disabled: d.steps.length === 1, onclick: () => { d.steps.splice(n, 1); resetDraftKeep(); render(); } }, '✕'))))),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => { const last = d.steps[d.steps.length - 1]; d.steps.push({ title: '', assigneeId: '', due: last ? R.addDays(last.due || today(), 2) : today() }); render(); } }, '+ Add step'),
      ui.draftErr ? h('p', { class: 'err', role: 'alert' }, ui.draftErr) : null,
      h('div', { class: 'modal-foot' },
        h('button', { type: 'button', class: 'btn ghost', onclick: close }, 'Cancel'),
        h('button', { type: 'submit', class: 'btn primary' }, 'Create project'))));
}

function resetDraftKeep() {
  for (const k of Object.keys(ui.keep)) if (k.startsWith('n-s')) delete ui.keep[k];
}

function updatePreview() {
  const el = document.getElementById('n-preview');
  if (el) el.textContent = 'FR-#### · ' + [ui.draft.vessel.trim() || 'Vessel', ui.draft.title.trim() || 'Job'].join(' · ');
}

// ---------------------------------------------------------------- one project

function viewProject(id) {
  const p = S.projects().find((x) => x.id === id);
  if (!p) return h('div', { class: 'empty' }, 'Project not found. ', h('a', { href: '#/' }, 'Back to projects'));
  const u = me();
  const t = today();
  const st = R.projectStatus(p, t);
  const c = R.progress(p, t);
  const mgr = R.isManager(u, p);
  return [
    h('a', { href: '#/', class: 'back' }, '← Projects'),
    h('div', { class: 'proj-head' },
      h('div', null,
        h('div', { class: 'proj-meta' }, h('span', { class: 'num' }, p.number), statusChip(st)),
        h('h1', null, p.vessel, h('span', { class: 'job' }, ' · ' + p.title)),
        h('p', { class: 'muted' }, `PM: ${userName(p.pmId)} · Started ${fmtTime(p.createdAt)}`)),
      h('div', { class: 'proj-progress' }, donut(c, 92), legend(c))),
    h('div', { class: 'proj-cols' },
      h('section', { 'aria-label': 'Steps' },
        h('ol', { class: 'chain' }, p.steps.map((s, i) => stepCard(p, i, t))),
        mgr && !R.isClosed(p) ? addStepForm(p) : null),
      h('aside', { class: 'log' },
        h('h2', null, 'Activity'),
        h('ul', null, (p.log || []).slice(0, 40).map((l) =>
          h('li', null, h('b', null, firstName(l.by)), ' ', l.text, h('small', null, fmtTime(l.at))))))),
  ];
}

function details(key, summary, ...body) {
  return h('details', { open: !!ui.open[key], ontoggle: (e) => { ui.open[key] = e.target.open; } }, h('summary', null, summary), ...body);
}

function stepCard(p, i, t) {
  const s = p.steps[i];
  const u = me();
  const state = R.stepState(p, i);
  const late = R.isLate(s, t);
  const can = R.canWorkOn(u, p, i);
  const mgr = R.isManager(u, p);
  const final = R.isFinal(s);
  const live = state === 'ready' || state === 'in-progress';
  const mine = s.assigneeId === u.id;
  const k = (x) => `${s.id}-${x}`;
  const label = final && live ? 'Waiting for PM check' : STATE_LABEL[state];

  const canAddSub = can && (live || (mgr && state === 'locked'));
  const subtasks = s.subtasks.length || canAddSub ? h('div', { class: 'subs' },
    h('h4', null, 'Sub-tasks', s.subtasks.length ? h('small', null, ` ${s.subtasks.filter((x) => x.done).length}/${s.subtasks.length}`) : null),
    h('ul', null, s.subtasks.map((x) => h('li', null, h('label', { class: x.done ? 'done' : '' },
      h('input', { type: 'checkbox', checked: x.done, disabled: !can || state === 'done',
        onchange: () => act(p.id, s.id, (pp, ii, uu, now) => R.toggleSubtask(pp, ii, x.id, uu, now), x.done ? 'Sub-task reopened' : 'Sub-task ticked') }),
      ' ', x.text, h('small', null, ` · ${firstName(x.by)}`))))),
    canAddSub ? h('form', { class: 'inline', onsubmit: (e) => { e.preventDefault(); act(p.id, s.id, (pp, ii, uu, now) => R.addSubtask(pp, ii, uu, ui.keep[k('sub')], now), 'Sub-task added', [k('sub')]); } },
      h('input', { id: k('sub'), placeholder: 'Add a sub-task, e.g. Order new gasket', 'aria-label': 'New sub-task' }),
      h('button', { class: 'btn small' }, 'Add')) : null) : null;

  const req = s.dateRequest;
  const reqBox = req ? h('div', { class: 'req req-' + req.state },
    req.state === 'pending'
      ? [h('p', null, h('b', null, `${firstName(req.by)} asked to move the date to ${R.fmtDate(req.newDue)}`), ` (was ${R.fmtDate(req.oldDue)}). Reason: ${req.reason}`),
        mgr ? h('div', { class: 'btn-row' },
          h('button', { class: 'btn small primary', onclick: () => act(p.id, s.id, (pp, ii, uu, now) => R.decideDate(pp, ii, uu, true, now), 'New date approved') }, 'Approve'),
          h('button', { class: 'btn small', onclick: () => act(p.id, s.id, (pp, ii, uu, now) => R.decideDate(pp, ii, uu, false, now), 'Date request rejected') }, 'Reject'))
          : h('p', { class: 'muted small' }, 'Waiting for the project manager.')]
      : h('p', { class: 'small' }, `Date change ${req.state === 'approved' ? 'approved' : req.state === 'rejected' ? 'rejected' : 'withdrawn'}: ${R.fmtDate(req.oldDue)} → ${R.fmtDate(req.newDue)}. Reason: ${req.reason}`)) : null;

  const work = can && live ? h('div', { class: 'work' },
    !final ? h('form', { class: 'update', onsubmit: (e) => { e.preventDefault(); act(p.id, s.id, (pp, ii, uu, now) => R.postUpdate(pp, ii, uu, ui.keep[k('upd')], now), 'Status updated', [k('upd')]); } },
      h('label', { for: k('upd') }, 'Status update'),
      h('textarea', { id: k('upd'), rows: 2, placeholder: 'What is happening right now? e.g. Waiting for parts from the store' }),
      h('button', { class: 'btn small' }, 'Post update')) : null,
    h('div', { class: 'btn-row' },
      state === 'ready' && !final ? h('button', { class: 'btn primary', onclick: () => act(p.id, s.id, R.startStep, 'Started. Others can see you are on it.') }, 'Start') : null,
      !final ? h('button', { class: 'btn ' + (state === 'in-progress' ? 'primary' : ''), onclick: () => act(p.id, s.id, R.completeStep, 'Done. The next person can start.') }, 'Mark done') : null,
      final && mgr ? h('button', { class: 'btn primary', onclick: () => act(p.id, s.id, R.completeStep, 'Checked and closed.') }, 'Checked, close project') : null),
    final && mgr ? sendBackForm(p) : null,
    mine && !final && !req ? details(k('date'), late ? 'Late? Ask for a new date (once)' : 'Ask for a new date (you can do this once)',
      h('form', { class: 'inline wrap', onsubmit: (e) => { e.preventDefault(); act(p.id, s.id, (pp, ii, uu, now) => R.requestDate(pp, ii, uu, ui.keep[k('nd')], ui.keep[k('why')], now), 'Sent to the project manager', [k('nd'), k('why')]); } },
        h('input', { id: k('nd'), type: 'date', 'aria-label': 'New due date', min: today() }),
        h('input', { id: k('why'), placeholder: 'Reason, e.g. supplier delay', 'aria-label': 'Reason' }),
        h('button', { class: 'btn small' }, 'Send request'))) : null,
    mine && !final && req && req.state !== 'pending' ? h('p', { class: 'muted small' }, 'You have used your one date change. Ask the project manager if it slips again.') : null) : null;

  const pmTools = mgr && state !== 'done' ? details(k('pm'), 'PM tools',
    h('div', { class: 'pm-tools' },
      h('form', { class: 'inline', onsubmit: (e) => { e.preventDefault(); act(p.id, s.id, (pp, ii, uu, now) => R.setDue(pp, ii, uu, ui.keep[k('due')] || s.due, now), 'Due date changed', [k('due')]); } },
        h('label', null, 'Due ', h('input', { id: k('due'), type: 'date', value: ui.keep[k('due')] || s.due })), h('button', { class: 'btn small' }, 'Save')),
      !final ? h('form', { class: 'inline', onsubmit: (e) => { e.preventDefault(); const names = Object.fromEntries(users().map((x) => [x.id, x.name])); act(p.id, s.id, (pp, ii, uu, now) => R.reassign(pp, ii, uu, ui.keep[k('who')] || s.assigneeId, now, names), 'Step reassigned', [k('who')]); } },
        h('label', null, 'Person ', personSelect(k('who'), ui.keep[k('who')] || s.assigneeId, (e) => { ui.keep[k('who')] = e.target.value; })), h('button', { class: 'btn small' }, 'Save')) : null,
      !final && s.status === 'todo' ? h('div', { class: 'btn-row' },
        h('button', { class: 'btn small', disabled: i === 0 || p.steps[i - 1].status !== 'todo', onclick: () => act(p.id, s.id, (pp, ii, uu, now) => R.moveStep(pp, ii, -1, uu, now), 'Moved up') }, '↑ Move up'),
        h('button', { class: 'btn small', disabled: R.isFinal(p.steps[i + 1]), onclick: () => act(p.id, s.id, (pp, ii, uu, now) => R.moveStep(pp, ii, 1, uu, now), 'Moved down') }, '↓ Move down'),
        h('button', { class: 'btn small danger', onclick: () => { if (confirm(`Remove "${s.title}"?`)) act(p.id, s.id, R.removeStep, 'Step removed'); } }, 'Remove')) : null)) : null;

  const history = s.updates.length > 1 ? details(k('hist'), `Earlier updates (${s.updates.length - 1})`,
    h('ul', { class: 'hist' }, s.updates.slice(1).map((x) => h('li', null, x.text, h('small', null, ` · ${firstName(x.by)}, ${fmtTime(x.at)}`))))) : null;

  return h('li', { class: `step st-${state}${late ? ' is-late' : ''}${final ? ' is-final' : ''}`, id: 's-' + s.id },
    h('div', { class: 'dot', 'aria-hidden': 'true' }, state === 'done' ? '✓' : final ? 'PM' : i + 1),
    h('div', { class: 'step-body' },
      h('div', { class: 'step-head' },
        h('div', null,
          h('h3', null, s.title),
          h('p', { class: 'muted small' }, `${userName(s.assigneeId)} · `,
            h('span', { class: late ? 'late-text' : '' }, state === 'done' ? `Done ${fmtTime(s.doneAt)}` : `${late ? 'Late, was due' : 'Due'} ${R.fmtDate(s.due)}`))),
        chip(late && state !== 'done' ? 'Late' : label, late && state !== 'done' ? 'late' : state)),
      s.note && state !== 'done' ? h('p', { class: 'note' }, h('b', null, 'Status: '), s.note, h('small', null, ` · ${s.updates[0] ? `${firstName(s.updates[0].by)}, ${fmtTime(s.updates[0].at)}` : ''}`)) : null,
      s.note && state === 'done' ? h('p', { class: 'note done' }, h('b', null, 'Last update: '), s.note) : null,
      reqBox, subtasks, work, history, pmTools));
}

function sendBackForm(p) {
  const done = p.steps.filter((s) => !R.isFinal(s) && s.status === 'done');
  if (!done.length) return null;
  const key = 'sb-' + p.id;
  return details(key, 'Something not right? Send a step back',
    h('form', { class: 'inline wrap', onsubmit: (e) => {
      e.preventDefault();
      const sid = ui.keep[key + '-s'] || done[0].id;
      act(p.id, sid, (pp, ii, uu, now) => R.sendBack(pp, ii, uu, ui.keep[key + '-n'], now), 'Sent back. The project reopens at that step.', [key + '-n', key + '-s']);
    } },
      h('select', { id: key + '-s', 'aria-label': 'Step to send back' }, done.map((s) => h('option', { value: s.id }, `${s.title} (${firstName(s.assigneeId)})`))),
      h('input', { id: key + '-n', placeholder: 'What needs fixing?', 'aria-label': 'What needs fixing' }),
      h('button', { class: 'btn small' }, 'Send back')));
}

function addStepForm(p) {
  const key = 'add-' + p.id;
  return details(key, '+ Add a step (goes before the PM final check)',
    h('form', { class: 'inline wrap add-step', onsubmit: async (e) => {
      e.preventDefault();
      const fields = { title: ui.keep[key + '-t'], assigneeId: ui.keep[key + '-p'], due: ui.keep[key + '-d'] };
      const err = await S.mutate(p.id, (pp) => R.addStep(pp, me(), fields, Date.now()));
      if (!err) clearKeep(key + '-t', key + '-p', key + '-d');
      toast(err || 'Step added', !!err);
    } },
      h('input', { id: key + '-t', placeholder: 'Step name', 'aria-label': 'Step name' }),
      personSelect(key + '-p', ui.keep[key + '-p'], (e) => { ui.keep[key + '-p'] = e.target.value; }),
      h('input', { id: key + '-d', type: 'date', 'aria-label': 'Due date' }),
      h('button', { class: 'btn small primary' }, 'Add step')));
}

// ---------------------------------------------------------------- my work

function viewWork() {
  const u = me();
  const items = R.inbox(u, S.projects(), users(), today());
  const groups = [
    ['Needs you now', items.filter((x) => x.urgent)],
    ['Your turn', items.filter((x) => !x.urgent && (x.kind === 'ready' || x.kind === 'check'))],
    ['In progress', items.filter((x) => !x.urgent && x.kind === 'doing')],
  ];
  const label = { people: 'Sign-ups', date: 'Date request', late: 'Late', check: 'Final check', watch: 'Late (your project)', ready: 'Ready', doing: 'Doing' };
  return [
    h('div', { class: 'page-head' }, h('h1', null, 'My work')),
    items.length ? groups.filter(([, list]) => list.length).map(([title, list]) => h('section', { class: 'work-group' },
      h('h2', null, title, h('small', null, ` ${list.length}`)),
      h('ul', { class: 'work-list' }, list.map((x) => h('li', null,
        h('a', { href: x.kind === 'people' ? '#/people' : `#/p/${x.p.id}`, onclick: () => { if (x.p) setTimeout(() => document.getElementById('s-' + x.p.steps[x.i].id)?.scrollIntoView({ block: 'center' }), 50); } },
          h('span', { class: 'wk wk-' + x.kind }, label[x.kind]),
          h('span', { class: 'wtext' },
            x.p ? h('b', null, `${x.p.steps[x.i].title}`) : null,
            x.p ? h('small', null, `${x.p.number} · ${x.p.vessel}`) : null,
            h('span', null, x.text))))))))
      : h('div', { class: 'empty' }, 'Nothing waiting for you right now.'),
  ];
}

// ---------------------------------------------------------------- people

function viewPeople() {
  const u = me();
  if (u.role !== 'admin') return h('div', { class: 'empty' }, 'Only the admin can manage people.');
  const all = users();
  const pending = all.filter((x) => x.status === 'pending');
  const rest = all.filter((x) => x.status !== 'pending').sort((a, b) => a.name.localeCompare(b.name));
  const roleSelect = (id, value) => h('select', { id, value: ui.keep[id] || value, 'aria-label': 'Role', onchange: (e) => { ui.keep[id] = e.target.value; } },
    Object.entries(R.ROLES).map(([k, l]) => h('option', { value: k }, l)));
  const save = async (id, patch, msg) => { const err = await S.updateUser(id, patch); toast(err || msg, !!err); };
  return [
    h('div', { class: 'page-head' }, h('h1', null, 'People')),
    h('section', { class: 'panel' },
      h('h2', null, 'Waiting for approval', h('small', null, ` ${pending.length}`)),
      pending.length ? h('ul', { class: 'people' }, pending.map((x) => h('li', null,
        h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(x.name)),
        h('span', { class: 'p-text' }, h('b', null, x.name), h('small', null, x.email)),
        roleSelect('role-' + x.id, 'technician'),
        h('button', { class: 'btn small primary', onclick: () => save(x.id, { status: 'active', role: ui.keep['role-' + x.id] || 'technician' }, `${x.name} can now sign in`) }, 'Approve'),
        h('button', { class: 'btn small danger', onclick: () => save(x.id, { status: 'disabled' }, 'Sign-up turned down') }, 'Turn down'))))
        : h('p', { class: 'muted' }, 'No one waiting. New people use "Create account" on the sign-in page.')),
    h('section', { class: 'panel' },
      h('h2', null, 'Team'),
      h('ul', { class: 'people' }, rest.map((x) => h('li', { class: x.status === 'disabled' ? 'off' : '' },
        h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(x.name)),
        h('span', { class: 'p-text' }, h('b', null, x.name, x.id === u.id ? ' (you)' : ''), h('small', null, x.email)),
        x.id === u.id ? h('span', { class: 'muted small' }, R.ROLES[x.role]) : [
          roleSelect('role-' + x.id, x.role),
          h('button', { class: 'btn small', onclick: () => save(x.id, { role: ui.keep['role-' + x.id] || x.role }, 'Role saved') }, 'Save role'),
          x.status === 'disabled'
            ? h('button', { class: 'btn small', onclick: () => save(x.id, { status: 'active' }, `${x.name} switched back on`) }, 'Switch on')
            : h('button', { class: 'btn small danger', onclick: () => save(x.id, { status: 'disabled' }, `${x.name} switched off`) }, 'Switch off'),
        ])))),
  ];
}

// ---------------------------------------------------------------- render

let lastView = '';

function render() {
  const focus = document.activeElement;
  const fid = focus && focus.id;
  const sel = fid && typeof focus.selectionStart === 'number' ? [focus.selectionStart, focus.selectionEnd] : null;
  const scroll = window.scrollY;

  const u = me();
  let tree;
  if (!u || u.status !== 'active') tree = viewAuth();
  else {
    const r = route();
    const main = r.view === 'project' ? viewProject(r.id) : r.view === 'work' ? viewWork() : r.view === 'people' ? viewPeople() : viewProjects();
    tree = shell(main);
  }
  $app.replaceChildren(tree);

  const viewKey = location.hash + (u ? u.id : '');
  if (viewKey !== lastView) { lastView = viewKey; window.scrollTo(0, 0); } else window.scrollTo(0, scroll);
  if (fid) {
    const el = document.getElementById(fid);
    if (el) {
      el.focus({ preventScroll: true });
      if (sel && el.setSelectionRange) try { el.setSelectionRange(sel[0], sel[1]); } catch { /* date inputs */ }
    }
  }
}

$app.addEventListener('input', (e) => { if (e.target.id) ui.keep[e.target.id] = e.target.value; });
$app.addEventListener('change', (e) => { if (e.target.id && e.target.tagName === 'SELECT') ui.keep[e.target.id] = e.target.value; });
window.addEventListener('hashchange', () => { ui.modal = null; render(); });

(async () => {
  try {
    S = await createStore(firebaseConfig);
    await S.ready;
    S.onChange(render);
    render();
  } catch (e) {
    console.error(e);
    $app.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
      h('h1', null, 'Could not start'), h('p', null, 'Check the internet connection and the Firebase settings in js/config.js, then reload.'))));
  }
})();
