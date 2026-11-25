#!/usr/bin/env bash
# Free one or more TCP ports on Windows (Git Bash) or Unix. Usage: scripts/kill-port.sh 3000 3001
for port in "$@"; do
  if command -v netstat >/dev/null && [[ "$(uname -s)" == MINGW* || "$(uname -s)" == MSYS* ]]; then
    for pid in $(netstat -ano | grep -E "[:.]$port\s.*LISTENING" | awk '{print $NF}' | sort -u); do taskkill //F //PID "$pid" >/dev/null 2>&1 && echo "killed $pid on :$port"; done
  else
    lsof -ti tcp:"$port" | xargs -r kill -9
  fi
done
