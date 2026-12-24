# RFC 0007: Version Control

- **Status**: Proposed (25 December 2026)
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

- The status bar shows the branch of the active tab's folder, the number of changed files and commits ahead or behind
  (today it shows a fixed `main`: [RFC 0003](0003-terminal-workspace.md)).
- A **Changes** panel (beside **Processes**) lists changed files; clicking one shows the diff. Staging, commit, switch
  branch, pull and push are buttons that run the matching `git` command **visibly in the terminal**, so the person sees
  and learns what ran.
- State is read with the `git` program on the machine (`git status --porcelain`), refreshed when the folder changes and
  after each command (RFC 0006 knows when a command ends).
- Works the same in an SSH session when git is on the remote host.

**Phase 2: code hosts** (needs sign-in, RFC 0005)

- GitHub first, then GitLab: the current branch's pull request (title, state, reviews), build checks, and a link to open
  it in the browser. Create a pull request from the panel.
- Access to a code host is asked for separately from sign-in, with the smallest scopes.

**With AI** ([RFC 0008](0008-ai-assistant-agents-and-mcp.md)): draft a commit message from the staged diff, explain a
merge conflict, summarise a pull request. Always shown for the person to accept or edit.

**Other systems**: git only at first. Mercurial or others only if people ask.

## 3. Implementation

*Not yet:* everything.

## 4. Decisions

*Proposed (25 December 2026):*

| Decision | Detail |
|---|---|
| Use the machine's `git`, not a git library | Same behaviour, settings, hooks and credentials as the person's own git. |
| Actions run visibly in the terminal | No hidden git commands that change the repository. |
| Git only; GitHub then GitLab for hosting | Covers most people; others on request. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| How far the panel goes | Status, diff, stage, commit, branch, push and pull; leave history graphs and rebases to git and other tools. |
| Bitbucket and Azure DevOps | When asked. |
