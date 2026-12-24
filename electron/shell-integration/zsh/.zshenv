# Orbit Terminal shell integration for Zsh (RFC 0006). Zsh starts with ZDOTDIR pointing here; each file
# loads the person's own file of the same name. Not tested yet (no zsh on the development machine).
__orbit_zdotdir=$ZDOTDIR
ZDOTDIR=${ORBIT_USER_ZDOTDIR:-$HOME}
[[ -f $ZDOTDIR/.zshenv ]] && source $ZDOTDIR/.zshenv
ORBIT_USER_ZDOTDIR=$ZDOTDIR
ZDOTDIR=$__orbit_zdotdir
