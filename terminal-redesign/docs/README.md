# Orbit Terminal documentation

| Where | What it holds |
| --- | --- |
| [`rfcs/`](rfcs/README.md) | **Source of truth**, one RFC per module or cross-cutting area: specification, what is built and where, decisions with dates, open questions |
| [`status.md`](status.md) | What runs today, how it is checked, what is not yet tested, the gaps |
| [`roadmap.md`](roadmap.md) | Phases and what each still needs |
| [`development/`](development/guide.md) | The [development guide](development/guide.md): set up, run in the browser and in Electron, try it, checks, troubleshooting |
| [`glossary.md`](glossary.md) · [`references.md`](references.md) | Terms; sources behind the RFCs |

No `operations/` or `integrations/` yet: there are no servers and no outside systems. Add them when there are.

## How we document

1. **One place per fact.** A rule or decision lives in the RFC of its area; other documents link to it instead of
   repeating it. Setup and run steps live in `development/`; the README only summarises and links.
2. **Change the docs with the code**, in the same commit:
   - the area's RFC: *Specification* if a rule changed, *Implementation* (what is built, *Not yet*, where the code lives),
     a row in *Decisions* with the date, and *Updated*;
   - the RFC index (`rfcs/README.md`) when a status changes or an RFC is added;
   - `status.md` and `roadmap.md` when something is finished or the plan moves;
   - the root `README.md` when the module list, the layout or the way to run it changes;
   - `CLAUDE.md` when a working rule changes.
3. **New module or new cross-cutting area → new RFC** with the next number, using the template in
   [`rfcs/README.md`](rfcs/README.md#writing-an-rfc). New how-to for an outside system → a file in `integrations/`;
   for running servers → `operations/`.
4. **Write for a newcomer**: plain language, short sentences, the real names of buttons and screens, commands that can
   be copied and run, dates as day month year. No secrets, passwords or personal data, ever.
