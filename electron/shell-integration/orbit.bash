# Orbit Terminal shell integration for Bash (RFC 0006).
# Started as `bash --rcfile <this file> -i`: it loads the person's own ~/.bashrc first, then adds marks
# that tell the terminal where each command starts and ends, its exit code and the current folder.
if [ -z "${__orbit_rc_loaded-}" ]; then
  __orbit_rc_loaded=1
  if [ -f "$HOME/.bashrc" ]; then
    . "$HOME/.bashrc"
  fi
fi

if [ -n "${__orbit_loaded-}" ]; then
  return 0
fi
__orbit_loaded=1

# A command typed with a leading space is not recorded (RFC 0006), the shell's own rule.
case ":${HISTCONTROL-}:" in
  *:ignorespace:* | *:ignoreboth:*) ;;
  *) HISTCONTROL="${HISTCONTROL:+$HISTCONTROL:}ignorespace" ;;
esac

__orbit_escape() {
  local s=$1
  s=${s//\\/\\\\}
  s=${s//;/\\x3b}
  s=${s//$'\n'/\\x0a}
  s=${s//$'\a'/}
  s=${s//$'\e'/}
  builtin printf '%s' "$s"
}

__orbit_urlpath() {
  local LC_ALL=C s=$1 out='' c i
  for ((i = 0; i < ${#s}; i++)); do
    c=${s:i:1}
    case $c in
      [a-zA-Z0-9/._~-]) out+=$c ;;
      *) builtin printf -v c '%%%02X' "'$c"; out+=$c ;;
    esac
  done
  builtin printf '%s' "$out"
}

__orbit_history_number() {
  local line
  line=$(HISTTIMEFORMAT='' builtin history 1)
  if [[ $line =~ ^\ *([0-9]+) ]]; then
    builtin printf '%s' "${BASH_REMATCH[1]}"
  fi
}

__orbit_ready=0
__orbit_running=0
__orbit_last_history=$(__orbit_history_number)

__orbit_preexec() {
  [ "$__orbit_ready" = 1 ] || return 0
  [ -n "${COMP_LINE-}" ] && return 0
  case "$BASH_COMMAND" in
    __orbit_precmd*) return 0 ;;
  esac
  __orbit_ready=0
  local line number command
  line=$(HISTTIMEFORMAT='' builtin history 1)
  if [[ $line =~ ^\ *([0-9]+)\*?\ +(.*)$ ]]; then
    number=${BASH_REMATCH[1]}
    command=${BASH_REMATCH[2]}
  fi
  if [ -n "${number-}" ] && [ "$number" != "$__orbit_last_history" ]; then
    __orbit_last_history=$number
    builtin printf '\e]633;E;%s\a' "$(__orbit_escape "$command")"
  else
    # Not in the shell's history (leading space, or history turned off): not recorded.
    builtin printf '\e]633;U\a'
  fi
  builtin printf '\e]133;C\a'
  __orbit_running=1
}

__orbit_precmd() {
  local code=$?
  if [ "$__orbit_running" = 1 ]; then
    builtin printf '\e]133;D;%s\a' "$code"
    __orbit_running=0
  fi
  builtin printf '\e]7;file://%s%s\a' "${HOSTNAME-}" "$(__orbit_urlpath "$PWD")"
  builtin printf '\e]133;A\a'
  __orbit_ready=1
  return $code
}

# Keep an existing DEBUG trap working.
__orbit_previous_debug=$(trap -p DEBUG | sed -E "s/^trap -- '(.*)' DEBUG$/\1/")
if [ -n "$__orbit_previous_debug" ]; then
  trap '__orbit_preexec; eval "$__orbit_previous_debug"' DEBUG
else
  trap '__orbit_preexec' DEBUG
fi

if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]]; then
  PROMPT_COMMAND=("__orbit_precmd" "${PROMPT_COMMAND[@]}")
else
  PROMPT_COMMAND="__orbit_precmd${PROMPT_COMMAND:+; $PROMPT_COMMAND}"
fi
