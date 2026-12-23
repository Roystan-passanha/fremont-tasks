# Fremont Tasks

A task tracker for vessel service jobs. The project manager builds the chain of steps for each job (for example technician, then delivery). Each person updates their own step, and the next step only unlocks when the one before it is done. The PM does a final check before the job closes.

Live demo: https://roystan-passanha.github.io/fremont-tasks/

Concept tool built for Fremont. Not an official Fremont system. The demo uses made-up people and vessels.

## What it does

- Sign in with email and password. New people use "Create account" and wait until the admin approves them and gives them a role: admin, project manager, technician or delivery.
- The PM creates a project by picking the vessel and the job. The tool names it, for example `FR-0147 · MV Blue Horizon · Boiler repair`, and adds the steps in order with a person and due date for each.
- A PM final check step is added at the end of every project. The PM can close the job or send any step back with a note.
- Each step shows Locked, Ready to start, In progress, Done or Late. Only the person on the step (or the PM) can change it.
- People post status updates ("Waiting for parts from the store") that everyone sees.
- Anyone on a step can add sub-tasks. A step can't be marked done while it has open sub-tasks.
- If a step is late, the person can ask for a new due date once, with a reason. The PM approves or rejects it. After that only the PM can change the date.
- Each project card has a pie of steps by status (done, in progress, late, waiting) and the % complete, so the PM doesn't need to open every project.
- Search by vessel, job number, person or step. Filters for open, mine, late, waiting for PM check and closed.
- "My work" lists what needs you: your turn, late steps, date requests, final checks and new sign-ups.
- An activity log on every project records who did what and when.
- It works on phones.

## Demo mode and real mode

With `js/config.js` set to `null` the site runs in demo mode: sample data lives in your browser, and you can sign in as any sample person. Open two tabs as different people (for example Sara the PM and Ahmed the technician) to watch hand-offs happen live.

Paste a Firebase web config into `js/config.js` and the same site switches to real logins (Firebase Authentication) and shared live data (Cloud Firestore). See [SETUP.md](SETUP.md). The free Firebase plan is enough for a small team.

## How it is built

Plain HTML, CSS and JavaScript modules with no build step.

| File | What it is |
| --- | --- |
| `js/rules.js` | Workflow rules as pure functions: step order, permissions, date requests, progress, search |
| `js/store.js` | Data layer with two versions: demo (localStorage) and Firebase |
| `js/app.js` | Screens: sign in, projects, project, my work, people |
| `js/sample.js` | Made-up demo data, dated relative to today |
| `firestore.rules` | Database security rules for real mode |
| `tests/` | Tests for the rules and the demo store (`npm test`, Node 20+) |

The rules in `js/rules.js` run in the browser. In real mode, `firestore.rules` makes sure only approved people can read anything, only the admin can approve people or change roles, and only PMs can create projects or change the job number or PM. Finer checks (for example who may tick a sub-task) are enforced by the app, not the database.

## Run it locally

```
python3 -m http.server 8000   # then open http://localhost:8000
npm test
```

## Licence

MIT
