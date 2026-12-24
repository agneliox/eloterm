# RFC 0007: Version Control

- **Status**: Accepted; built (25 December 2026)
- **Module**: Version control (git in the terminal, code hosts)
- **Needs**: RFC 0002 (a real shell); RFC 0005 for code host features
- **Updated**: 25 December 2026

## 1. Summary

Orbit Terminal knows when a tab is inside a repository and shows what matters (branch, changes, ahead and behind)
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
  `ORBIT_GITHUB_CLIENT_ID`, `ORBIT_GITLAB_CLIENT_ID`).

**With AI** ([RFC 0008](0008-ai-assistant-agents-and-mcp.md)): draft a commit message from the staged diff, explain a
merge conflict, summarise a pull request. Always shown for the person to accept or edit.

**Other systems**: git only at first. Mercurial or others only if people ask.

## 3. Implementation

- *Built (25 December 2026):* phase 1 (status bar, Changes panel, diffs, visible actions) and phase 2 (GitHub and GitLab
  pull requests, approvals, checks, creating one, device sign-in, keychain token); **Draft with AI** for commit
  messages (RFC 0008). Checked by `tests/git.unit.test.cjs` (a real repository, quoting, GitHub flows against a local
  fake of its API) and the smoke check on this repository. *Not yet:* tried against the real GitHub and GitLab (Orbit
  has no registered OAuth app yet: the owner needs to create one); merge conflict help beyond asking the assistant.

**Where the code lives**

- Git state, actions, code hosts (`electron/features/git.cjs`); visible runs through the host (`electron/host/host.cjs`,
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

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| An Orbit OAuth app on GitHub and GitLab | The owner registers one so people do not need their own client ID. |
| Bitbucket and Azure DevOps | When asked. |
