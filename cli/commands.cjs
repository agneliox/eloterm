// The command names that make `eloterm` run the command line instead of the window (RFC 0013). Kept apart so the
// window can check them without loading the command line.
const COMMANDS = ['share', 'attach', 'ls', 'new', 'login', 'logout', 'devices', 'approve', 'deny', 'revoke', 'pair', 'status', 'host', 'help']

module.exports = { COMMANDS }
