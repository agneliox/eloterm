ZDOTDIR=$ORBIT_USER_ZDOTDIR
[[ -f $ZDOTDIR/.zshrc ]] && source $ZDOTDIR/.zshrc
# From here on zsh reads the person's own .zlogin and history settings.
ZDOTDIR=$ORBIT_USER_ZDOTDIR

setopt HIST_IGNORE_SPACE
autoload -Uz add-zsh-hook

__orbit_escape() {
  local s=$1
  s=${s//\\/\\\\}
  s=${s//;/\\x3b}
  s=${s//$'\n'/\\x0a}
  print -rn -- "$s"
}

__orbit_running=0

__orbit_preexec() {
  if [[ $1 == ' '* ]]; then
    print -n '\e]633;U\a'
  else
    print -rn -- $'\e]633;E;'"$(__orbit_escape "$1")"$'\a'
  fi
  print -n '\e]133;C\a'
  __orbit_running=1
}

__orbit_precmd() {
  local code=$?
  if (( __orbit_running )); then
    print -n "\e]133;D;$code\a"
    __orbit_running=0
  fi
  print -rn -- $'\e]7;file://'"$HOST${PWD// /%20}"$'\a'
  print -n '\e]133;A\a'
}

add-zsh-hook preexec __orbit_preexec
add-zsh-hook precmd __orbit_precmd
