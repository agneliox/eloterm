# Glossary

| Term | Meaning |
| --- | --- |
| **Terminal emulator** | The window people type commands into and read output from. Orbit Terminal is one. GNOME Terminal, Konsole, Alacritty, Hyper and Tabby are others. |
| **Shell** | The program that runs inside the emulator and interprets commands, such as Bash or Zsh. Orbit Terminal does not replace it. |
| **Pseudo-terminal (PTY)** | A pair of operating-system endpoints that lets a program (the emulator) act as a terminal for another program (the shell). Phase 2 needs one ([RFC 0002](rfcs/0002-architecture-and-technology.md)). |
| **node-pty** | A Node.js library that opens a pseudo-terminal; used by VS Code, Hyper and Tabby. |
| **portable-pty** | A Rust library that opens a pseudo-terminal on several platforms. |
| **xterm.js** | A library that draws terminal text in a web page; the terminal inside VS Code. |
| **Mock / mocked** | A fixed, made-up response shown instead of a real one. Every command response in the prototype is mocked. |
| **Pane** | One terminal view inside a tab. **Split & Move** arranges up to eight in a tab, side by side or one above the other. |
| **Process panel** | The right-hand panel listing the session's processes and figures ([RFC 0003](rfcs/0003-terminal-workspace.md)). |
| **Electron main process / preload** | The Node.js side of the desktop app, and the small script that decides what the page may reach ([RFC 0002](rfcs/0002-architecture-and-technology.md)). |
| **Shell integration** | A small script loaded into the shell that marks where each prompt, command and output starts, and the exit code, with OSC 133 escape sequences ([RFC 0006](rfcs/0006-command-history.md)). |
| **OAuth 2.0 / OpenID Connect, PKCE** | The standard ways to sign in with another provider's account; PKCE makes it safe for desktop apps ([RFC 0005](rfcs/0005-accounts-and-sign-in.md)). |
| **Device code** | Sign-in where the terminal shows a short code to enter on another device; used when no browser is at hand. |
| **Agent** | An AI that carries out a task in steps, proposing commands to run ([RFC 0008](rfcs/0008-ai-assistant-agents-and-mcp.md)). |
| **Approval mode** | What an agent may run without asking: everything asks, safe commands only, or anything in one folder. |
| **MCP (Model Context Protocol)** | An open standard that connects AI to tools and data through servers; Orbit Terminal would be a client and later a server. |
| **Skill** | A folder with a `SKILL.md` that teaches an AI how to do a task (the open Agent Skills format). |
| **Prompt injection** | Text in output, files or pages that tries to give an AI instructions; treated as data ([RFC 0010](rfcs/0010-security-and-privacy.md)). |
| **End-to-end encryption** | Data encrypted on the device with a key the server never has ([RFC 0009](rfcs/0009-sync-and-sessions-across-devices.md)). |
| **Orbit host, relay** | The background service that keeps sessions running on a person's machine, and the server that connects other devices to it, end-to-end encrypted. |
| **VS Code extension, `.vsix`** | A package that adds features to VS Code; `.vsix` is its file format ([RFC 0011](rfcs/0011-vs-code-extensions.md)). |
| **Extension host** | The separate process where extension code runs, with its own copy of the `vscode` API. |
| **Open VSX** | The open registry of VS Code extensions run by the Eclipse Foundation; where Orbit installs extensions from. |
| **Chat participant** | An extension's assistant inside VS Code's chat, called with `@name`; Orbit's would be `@orbit` ([RFC 0012](rfcs/0012-orbit-for-vs-code.md)). |
| **Extension terminal** | A VS Code terminal tab whose input and output an extension provides; used to attach to an Orbit live session. |
