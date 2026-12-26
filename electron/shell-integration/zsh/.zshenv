# Eloterm shell integration for Zsh (RFC 0006). Zsh starts with ZDOTDIR pointing here; each file
# loads the person's own file of the same name. Tested by tests/zsh.test.cjs.
__eloterm_zdotdir=$ZDOTDIR
ZDOTDIR=${ELOTERM_USER_ZDOTDIR:-$HOME}
[[ -f $ZDOTDIR/.zshenv ]] && source $ZDOTDIR/.zshenv
ELOTERM_USER_ZDOTDIR=$ZDOTDIR
ZDOTDIR=$__eloterm_zdotdir
