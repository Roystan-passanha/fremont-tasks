// Made-up people and jobs for demo mode. Dates are relative to today so the
// board always looks current. No real Fremont data.
import {
  buildProject, startStep, postUpdate, addSubtask, toggleSubtask, completeStep,
  requestDate, jobNumber, addDays, todayStr,
} from './rules.js';

export const DEMO_PASSWORD = 'demo123';

export const sampleUsers = [
  { id: 'u-admin', name: 'Office Admin', email: 'admin@demo.test', role: 'admin', status: 'active' },
  { id: 'u-sara', name: 'Sara Khan', email: 'sara@demo.test', role: 'pm', status: 'active' },
  { id: 'u-rahul', name: 'Rahul Menon', email: 'rahul@demo.test', role: 'pm', status: 'active' },
  { id: 'u-ahmed', name: 'Ahmed Ali', email: 'ahmed@demo.test', role: 'technician', status: 'active' },
  { id: 'u-joseph', name: "Joseph D'Souza", email: 'joseph@demo.test', role: 'technician', status: 'active' },
  { id: 'u-vikram', name: 'Vikram Rao', email: 'vikram@demo.test', role: 'technician', status: 'active' },
  { id: 'u-imran', name: 'Imran Shaikh', email: 'imran@demo.test', role: 'delivery', status: 'active' },
  { id: 'u-hassan', name: 'Hassan Omar', email: 'hassan@demo.test', role: 'delivery', status: 'active' },
  { id: 'u-faisal', name: 'Faisal Noor', email: 'faisal@demo.test', role: 'pending', status: 'pending' },
];

const U = Object.fromEntries(sampleUsers.map((u) => [u.id.slice(2), u]));

// Each job: vessel, title, pm, steps [title, person, due offset], and what has happened.
const jobs = [
  {
    vessel: 'MV Ocean Star', title: 'Main engine service', pm: 'sara', ago: 9,
    steps: [['Inspect engine and list parts', 'ahmed', -6], ['Overhaul fuel pumps', 'joseph', -1], ['Deliver spares to berth 4', 'imran', 2]],
    done: 2, extra: (p, t) => {
      ok(startStep(p, 2, U.imran, t));
      ok(postUpdate(p, 2, U.imran, 'Loaded the van. Waiting for port gate pass.', t));
      ok(addSubtask(p, 2, U.imran, 'Collect gate pass from agent', t));
    },
  },
  {
    vessel: 'MT Gulf Pearl', title: 'Cargo pump repair', pm: 'sara', ago: 7,
    steps: [['Strip and check cargo pump', 'vikram', -2], ['Fit new seals', 'vikram', 1], ['Deliver seal kit', 'hassan', 3]],
    done: 0, extra: (p, t) => {
      ok(startStep(p, 0, U.vikram, t));
      ok(postUpdate(p, 0, U.vikram, 'Impeller worn more than expected. Need a quote for a new one.', t));
      ok(addSubtask(p, 0, U.vikram, 'Send impeller photos to PM', t));
      ok(requestDate(p, 0, U.vikram, addDays(todayStr(), 2), 'Waiting on impeller from supplier', t));
    },
  },
  {
    vessel: 'MV Al Hamra Trader', title: 'Generator alarm fault', pm: 'rahul', ago: 4,
    steps: [['Find fault on generator 2', 'joseph', -1], ['Replace sensor and test', 'joseph', 1]],
    done: 2,
  },
  {
    vessel: 'MV Desert Wind', title: 'Annual safety equipment check', pm: 'rahul', ago: 2,
    steps: [['Check fire pumps', 'ahmed', 3], ['Service lifeboat davit', 'vikram', 5], ['Deliver certificates', 'imran', 6]],
    done: 0,
  },
  {
    vessel: 'MT Arabian Breeze', title: 'Steering gear service', pm: 'sara', ago: 12,
    steps: [['Drain and refill hydraulic oil', 'ahmed', -8], ['Replace steering pump filter', 'ahmed', -6], ['Deliver oil drums back to yard', 'hassan', -4]],
    done: 4,
  },
  {
    vessel: 'MV Ocean Star', title: 'Air compressor parts supply', pm: 'rahul', ago: 1,
    steps: [['Pick parts from store', 'imran', 1], ['Fit valves on compressor 1', 'vikram', 3]],
    done: 0, extra: (p, t) => {
      ok(startStep(p, 0, U.imran, t));
      ok(addSubtask(p, 0, U.imran, '2 x suction valve', t));
      ok(addSubtask(p, 0, U.imran, '1 x unloader kit', t));
      ok(toggleSubtask(p, 0, p.steps[0].subtasks[0].id, U.imran, t));
    },
  },
];

function ok(err) {
  if (err) throw new Error('sample data: ' + err);
}

export function sampleProjects(nowMs = Date.now()) {
  const today = todayStr(new Date(nowMs));
  const out = [];
  jobs.forEach((j, n) => {
    const created = nowMs - j.ago * 86400000;
    const steps = j.steps.map(([title, who, off]) => ({ title, assigneeId: U[who].id, due: addDays(today, off) }));
    const { project: p, error } = buildProject({ vessel: j.vessel, title: j.title, pmId: U[j.pm].id, steps }, jobNumber(141 + n), U[j.pm], created);
    if (error) throw new Error(error);
    p.id = 'p' + (n + 1);
    let t = created + 3600000;
    for (let i = 0; i < j.done && i < p.steps.length; i++) {
      const s = p.steps[i];
      const who = s.kind === 'final' ? U[j.pm] : sampleUsers.find((u) => u.id === s.assigneeId);
      startStep(p, i, who, t); t += 7200000;
      completeStep(p, i, who, t); t += 3600000;
    }
    if (j.extra) j.extra(p, Math.min(t, nowMs - 600000));
    out.push(p);
  });
  return out;
}
