# RFC 0007: Version Control

- **Status**: Accepted; built (25 December 2026)
- **Module**: Version control (git in the terminal, code hosts)
- **Needs**: RFC 0002 (a real shell); RFC 0005 for code host features
- **Updated**: 25 December 2026 (Changes panel review: clearer push state, file rows, code host set-up)

## 1. Summary

Eloterm knows when a tab is inside a repository and shows what matters (branch, changes, ahead and behind)
without the person typing `git status`. Signed in with GitHub or GitLab, it also shows pull requests and build checks
for the current branch. Git itself stays in charge: the terminal reads state and runs normal git commands, it does not
replace git.

## 2. Specification

**Phase 1: local git** (no account needed)

- The status bar shows the branch of the focused pane's folder, the number of changed files and commits ahead or behind;
  clicking it opens **Changes**.
- A **Changes** panel (rail button, Ctrl+Shift+G) lists **Staged** and **Changes** (untracked files included); clicking a
  file shows its diff. **Stage**, **Unstage**, **Stage all**, **Commit**, **Switch** and **Create** branch, **Pull**,
  **Push** (with `-u origin <branch>` when there is no upstream) and **Fetch** run the matching `git` command **visibly in
  the focused terminal**, so the person sees and learns what ran. File names and messages are quoted so they can never
  become another command. Nothing runs while another command is still running in that terminal.
- **Merge conflicts**: when a merge, rebase, cherry-pick or revert stops, the panel says which and what is coming in
  (for example "Merging feature"), with **Continue** (once no file has conflicts) and **Abort** (after a confirmation),
  which run `git <operation> --continue` or `--abort` visibly. Conflicted files get their own list. Opening one shows
  each conflict with both sides, labelled with the names git wrote (and the common base with `merge.conflictStyle
  diff3`); during a rebase the sides read *upstream* and *your commit*, because git's "ours" is then the branch being
  rebased onto. Per conflict: **Keep yours**, **Keep incoming**, **Keep both** (edits the file only) and **Ask the
  assistant** (the two sides go to the assistant, with the usual preview and secret masking, RFC 0008). Per file:
  **Whole file: yours / incoming** (`git checkout --ours|--theirs`) and **Mark resolved** (`git add`), both visible in
  the terminal.
- State is read with the `git` program on the machine (`git status --porcelain`), refreshed when the folder changes and
  after each command (RFC 0006 knows when a command ends).
- Works the same in an SSH session when git is on the remote host.

**Phase 2: code hosts** (needs sign-in, RFC 0005)

- GitHub and GitLab: the current branch's pull request or merge request (title, state, approvals and requested
  changes), build checks, and a link to open it in the browser. **Create** opens one from the panel.
- Access to a code host is asked for separately from sign-in: **Connect GitHub** or **Connect GitLab** starts the code
  host's device sign-in (a short code to enter in the browser), with scope `repo` on GitHub (needed for private
  repositories) and `api` on GitLab. The token is kept in the keychain (RFC 0010); **Disconnect** removes it.
- Device sign-in needs the client ID of an OAuth app; it is set in **Settings → Code hosts** (or
  `ELOTERM_GITHUB_CLIENT_ID`, `ELOTERM_GITLAB_CLIENT_ID`). Without one, the panel says so and offers **Open Code hosts
  settings** instead of a Connect button that would fail.
- The panel heading shows what is waiting: **↑** commits to push and **↓** to pull, **up to date**, or **not pushed**
  for a branch the remote does not have yet; **Push** and **Pull** are highlighted, with the count, when there is
  something to send or fetch. File rows show the file name first and its folder after it, muted, so the name stays
  readable when the panel is narrow; the status letter explains itself on hover (U is a new, untracked file). Errors
  appear next to what caused them, without Electron's wording, and can be dismissed.

**With AI** ([RFC 0008](0008-ai-assistant-agents-and-mcp.md)): draft a commit message from the staged diff, explain a
merge conflict, summarise a pull request. Always shown for the person to accept or edit.

**Other systems**: git only at first. Mercurial or others only if people ask.

## 3. Implementation

- *Built (25 December 2026):* phase 1 (status bar, Changes panel, diffs, visible actions) and phase 2 (GitHub and GitLab
  pull requests, approvals, checks, creating one, device sign-in, keychain token); **Draft with AI** for commit
  messages (RFC 0008). Checked by `tests/git.unit.test.cjs` (a real repository, quoting, GitHub flows against a local
  fake of its API) and the smoke check on this repository. *Not yet:* tried against the real GitHub and GitLab (Eloterm
  has no registered OAuth app yet: the owner needs to create one).
- *Built (25 December 2026):* a review of the Changes panel: the set-up hint instead of a failing Connect button,
  the push and pull state, file names before folders, dismissable errors next to their cause.
- *Built (25 December 2026):* merge conflict help. Checked by `tests/git.unit.test.cjs` (a real merge that stops: the
  operation and incoming branch, both blocks, keeping one side and then both, a stale block refused, a path outside the
  repository refused, the commands; a rebase that stops) and in the real window (two conflicts resolved from the panel,
  **Mark resolved** ran `git add` in the terminal, **Continue** enabled).

**Where the code lives**

- Git state, actions, merge conflicts (`operation`, `parseConflicts`, `resolveBlock`), code hosts
  (`electron/features/git.cjs`); visible runs through the host (`electron/host/host.cjs`,
  `runCommand`).
- Changes panel (`src/components/ChangesPanel.tsx`); status bar (`src/components/StatusBar.tsx`); Code hosts settings
  (`src/components/SettingsDialog.tsx`).

## 4. Decisions

| Decision | Detail |
|---|---|
| Use the machine's `git`, not a git library (25 December 2026) | Same behaviour, settings, hooks and credentials as the person's own git. Reading uses `GIT_OPTIONAL_LOCKS=0` so it never blocks the person's own git. |
| Actions run visibly in the terminal (25 December 2026) | No hidden git commands that change the repository. |
| Git only; GitHub and GitLab for hosting (25 December 2026) | Both built together, behind the same panel. |
| Device sign-in for code hosts (25 December 2026) | No client secret in the app and no browser inside it; the same flow works over SSH. |
| The panel stops at status, diff, stage, commit, branch, push and pull (25 December 2026) | Answers the open question: history graphs and rebases stay with git and other tools. |
| Conflict help edits the file, but staging and finishing stay visible git commands (25 December 2026) | Choosing a side per conflict is an edit the person asked for, like saving in an editor; staging, continuing and aborting change the repository, so they run in the terminal. Each choice names its conflict by a hash of its text, so a file changed meanwhile is not edited blindly. |
| No Connect button without an OAuth app (25 December 2026) | A button that can only fail is a dead end; the panel names the missing setting and opens it. Errors from the code host show in the pull request section, not at the top of the panel. |
| Sides are labelled by role, not by git's ours and theirs (25 December 2026) | "Ours" means the other branch during a rebase; labels say *yours* / *incoming*, or *upstream* / *your commit* when rebasing. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| An Eloterm OAuth app on GitHub and GitLab | The owner registers one so people do not need their own client ID. |
| Bitbucket and Azure DevOps | When asked. |
