owner=${token}
umask 077
lock=/data/local/tmp/adbk-server.owner
busy() { printf B; exit 0; }
if ! mkdir "$lock" 2>/dev/null; then
  [ ! -L "$lock" ] || busy
  for file in "$lock"/*; do
    [ -f "$file" ] && [ ! -L "$file" ] || busy
    pid=$(cat "$file") || busy
    case "$pid" in ''|0*|*[!0-9]*) busy ;; esac
    [ ! -d "/proc/$pid" ] || busy
    rm "$file" 2>/dev/null || busy
  done
  rmdir "$lock" 2>/dev/null && mkdir "$lock" 2>/dev/null || busy
fi
release() { rm -f "$lock/$owner"; rmdir "$lock" 2>/dev/null; }
trap release EXIT
trap 'exit 0' HUP INT TERM
echo "$$" > "$lock/$owner" || exit 1
printf A
read -r done
