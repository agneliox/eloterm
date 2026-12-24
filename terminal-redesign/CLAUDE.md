# Orbit Terminal: rules for working on this project

Read these before changing anything:
- **`docs/README.md`**: the documentation map and how we document.
- **`docs/rfcs/`**: the source of truth, one RFC per module or cross-cutting area (index in `docs/rfcs/README.md`).
  Read the RFC of the area you change.
- **`docs/status.md`**, **`docs/roadmap.md`**: what runs today and what comes next.
- **`docs/development/guide.md`**: how to run, try and check the code.

## Keep everything consistent
When a feature, rule or decision changes, update in the same commit:
1. the code,
2. the area's RFC in `docs/rfcs/`: *Specification* if a rule changed, *Implementation* (what is built, *Not yet*, where the
   code lives), a dated row in *Decisions*, and the *Updated* date; a new module or cross-cutting area gets a new RFC with
   the next number (template in `docs/rfcs/README.md`),
3. `docs/rfcs/README.md` when a status changes or an RFC is added; `docs/status.md` and `docs/roadmap.md` when something
   is finished or the plan moves; the root `README.md` when modules, layout or how to run change,
4. this file if a working rule changes.
Never let the code silently contradict an RFC. If they disagree, ask which one is right.
Code comments cite the RFC (`(RFC 0003)`), not section numbers.

## Principles
- **Prototype honesty.** Until a pseudo-terminal exists, responses are mocked and nothing may look like it runs a real
  command (RFC 0001, RFC 0002).
- **Emulator, not shell.** Orbit Terminal is the window; it runs the person's own shell (RFC 0001).
- **Locked-down window.** `contextIsolation: true`, `nodeIntegration: false`; the page reaches the system only through a
  narrow preload bridge (RFC 0002).
- **One colour system.** Components use the colour names in `src/App.css`, never raw colours; both themes define every
  name (RFC 0004).
- **Hide, don't overlap.** Narrow windows remove secondary information instead of covering the terminal (RFC 0004).

## Checks
`npm run build` and `npm run lint` must pass before a change is done.
