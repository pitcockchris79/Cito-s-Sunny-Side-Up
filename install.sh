#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Sunny Side Up — Turnkey One-Liner Installer
# Usage (Remote):
#   curl -fsSL https://raw.githubusercontent.com/pitcockchris79/Cito-s-Sunny-Side-Up/main/install.sh | bash
# Usage (Local inside repo):
#   bash install.sh [--port 3000] [--mode local|firebase] [--no-start]
# ==============================================================================

REPO_URL="${SUNNY_REPO_URL:-https://github.com/pitcockchris79/Cito-s-Sunny-Side-Up.git}"
BRANCH="${SUNNY_BRANCH:-main}"
INSTALL_DIR="${SUNNY_DIR:-$HOME/sunny-side-up}"
PORT="${PORT:-3000}"
STORAGE_MODE="${STORAGE_MODE:-local}"
GEMINI_KEY_ARG="${GEMINI_API_KEY:-}"
NO_START=false
BIND_HOST="${SUNNY_HOST:-0.0.0.0}"   # 0.0.0.0 so an ESP32 bridge on the LAN can POST telemetry; use --local-only for loopback
DEV_MODE=false

# ANSI colors (disabled automatically if not a TTY)
if [[ -t 1 ]]; then
  YELLOW='\033[1;33m'
  GREEN='\033[0;32m'
  CYAN='\033[0;36m'
  RED='\033[0;31m'
  DIM='\033[2m'
  RESET='\033[0m'
else
  YELLOW='' GREEN='' CYAN='' RED='' DIM='' RESET=''
fi

log()  { printf "${CYAN}[sunny]${RESET} %s\n" "$*"; }
ok()   { printf "${GREEN}  ✓${RESET} %s\n" "$*"; }
warn() { printf "${YELLOW}  !${RESET} %s\n" "$*"; }
err()  { printf "${RED}  ✗${RESET} %s\n" "$*" >&2; }

usage() {
  cat <<'EOF'
Sunny Side Up — One-Liner Installer

Options:
  --dir <path>         Target installation directory (default: ~/sunny-side-up or current repo)
  --port <port>        Server port (default: 3000)
  --mode <mode>        Storage mode: local (SQLite/JSON) or firebase (default: local)
  --gemini-key <key>   Configure GEMINI_API_KEY in .env.local
  --dev                Launch development server after install instead of production build
  --local-only         Bind 127.0.0.1 only (ESP32 bridge on the LAN will NOT be able to push)
  --lan                Bind 0.0.0.0 (default; required for the ESP32 bridge)
  --no-start           Install, build, and configure desktop launcher without starting server
  -h, --help           Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir)        INSTALL_DIR="$2"; shift 2 ;;
    --port)       PORT="$2"; shift 2 ;;
    --mode)       STORAGE_MODE="$2"; shift 2 ;;
    --gemini-key) GEMINI_KEY_ARG="$2"; shift 2 ;;
    --dev)        DEV_MODE=true; shift ;;
    --no-start)   NO_START=true; shift ;;
    --local-only) BIND_HOST=127.0.0.1; shift ;;
    --lan)        BIND_HOST=0.0.0.0; shift ;;
    -h|--help)    usage; exit 0 ;;
    *)            err "Unknown option: $1"; usage; exit 1 ;;
  esac
done

printf "\n${YELLOW}☀  Sunny Side Up — Solar Inverter Telemetry Installer${RESET}\n"
printf -- "${DIM}--------------------------------------------------------${RESET}\n\n"

# 1. Ensure Node.js (>= 18) and npm are available
ensure_node() {
  # Load nvm if installed so non-login shells find Node
  if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
    # shellcheck disable=SC1091
    source "$HOME/.nvm/nvm.sh" || true
  fi

  local need_install=false
  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    need_install=true
  else
    local major
    major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
    if [[ "$major" -lt 18 ]]; then
      warn "Detected Node.js v$(node -v). Node.js >= 18 is required (v22 recommended for native SQLite)."
      need_install=true
    fi
  fi

  if [[ "$need_install" == true ]]; then
    if command -v curl >/dev/null 2>&1; then
      log "Installing Node.js 22 LTS via nvm..."
      curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
      export NVM_DIR="$HOME/.nvm"
      # shellcheck disable=SC1091
      source "$NVM_DIR/nvm.sh"
      nvm install 22
      nvm alias default 22
      nvm use 22
    else
      err "Node.js >= 18 and npm are required. Please install Node.js 22 LTS from https://nodejs.org and re-run."
      exit 1
    fi
  fi

  ok "Node.js $(node -v) & npm $(npm -v) ready"
}

ensure_node

# 2. Detect existing repo vs fresh clone
if [[ -f "$PWD/package.json" && -f "$PWD/server.ts" ]]; then
  INSTALL_DIR="$PWD"
  log "Using existing project directory: $INSTALL_DIR"
else
  if ! command -v git >/dev/null 2>&1; then
    err "git is required to clone the repository."
    exit 1
  fi

  if [[ -d "$INSTALL_DIR/.git" ]]; then
    log "Updating existing installation at $INSTALL_DIR..."
    git -C "$INSTALL_DIR" fetch origin "$BRANCH" --quiet || true
    git -C "$INSTALL_DIR" pull --ff-only origin "$BRANCH" || warn "Could not fast-forward git branch; continuing with current files."
  else
    log "Cloning Sunny Side Up into $INSTALL_DIR..."
    mkdir -p "$(dirname "$INSTALL_DIR")"
    git clone --branch "$BRANCH" --depth 1 "$REPO_URL" "$INSTALL_DIR"
  fi
fi

cd "$INSTALL_DIR"
mkdir -p data

# 3. Configure .env.local if missing
ENV_FILE="$INSTALL_DIR/.env.local"
if [[ ! -f "$ENV_FILE" ]]; then
  log "Creating .env.local (mode=$STORAGE_MODE, port=$PORT)..."
  cat > "$ENV_FILE" <<EOF
# Sunny Side Up local configuration (auto-generated by install.sh)
STORAGE_MODE=$STORAGE_MODE
SQLITE_PATH=./data/sunny.db
PORT=$PORT
HOST=$BIND_HOST
GEMINI_API_KEY=$GEMINI_KEY_ARG
# API_TOKEN=$(openssl rand -hex 24 2>/dev/null || echo "")
EOF
  ok "Created $ENV_FILE"
else
  # Sync Gemini key only if explicitly provided via flag
  if [[ -n "$GEMINI_KEY_ARG" ]]; then
    if grep -q '^GEMINI_API_KEY=' "$ENV_FILE"; then
      sed -i.bak "s|^GEMINI_API_KEY=.*|GEMINI_API_KEY=$GEMINI_KEY_ARG|" "$ENV_FILE" && rm -f "$ENV_FILE.bak"
    else
      printf "\nGEMINI_API_KEY=%s\n" "$GEMINI_KEY_ARG" >> "$ENV_FILE"
    fi
    ok "Updated GEMINI_API_KEY in $ENV_FILE"
  else
    ok "Preserved existing $ENV_FILE"
  fi
  # Respect existing PORT from .env.local unless --port was passed explicitly
  EXISTING_PORT="$(grep -E '^PORT=' "$ENV_FILE" | tail -n1 | cut -d'=' -f2 | tr -d '[:space:]' || true)"
  if [[ -n "$EXISTING_PORT" ]]; then
    PORT="$EXISTING_PORT"
  fi
fi

# 4. Install dependencies cleanly
log "Installing npm dependencies..."
npm install --no-audit --no-fund
ok "Dependencies installed cleanly"

# 5. Build production bundle & run verification tests
log "Building frontend & Node backend bundle..."
npm run build
ok "Production build complete (dist/)"

log "Running unit tests..."
npm test
ok "All unit tests passing"

# 6. Install CLI launcher & Desktop Application Icon
BIN_DIR="$HOME/.local/bin"
LAUNCHER="$BIN_DIR/sunny-side-up"
RESOLVED_NODE="$(command -v node)"
mkdir -p "$BIN_DIR"

cat > "$LAUNCHER" <<EOF
#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/bin:/usr/bin:/bin:\$HOME/.local/bin:\$PATH"
APP_DIR="$INSTALL_DIR"
NODE_BIN="$RESOLVED_NODE"

# Fallback Node discovery if moved
if [[ ! -x "\$NODE_BIN" ]]; then
  if [[ -s "\$HOME/.nvm/nvm.sh" ]]; then
    # shellcheck disable=SC1091
    source "\$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
  fi
  NODE_BIN="\$(command -v node || true)"
fi

if [[ -z "\$NODE_BIN" || ! -x "\$NODE_BIN" ]]; then
  command -v notify-send >/dev/null 2>&1 && notify-send "Sunny Side Up" "Node.js binary not found. Re-run install.sh." || true
  echo "Error: Node.js binary not found." >&2
  exit 1
fi

cd "\$APP_DIR"

APP_PORT="$PORT"
APP_HOST="127.0.0.1"
if [[ -f "\$APP_DIR/.env.local" ]]; then
  ENV_PORT="\$(grep -E '^PORT=' "\$APP_DIR/.env.local" | tail -n1 | cut -d'=' -f2 | tr -d '[:space:]' || true)"
  ENV_HOST="\$(grep -E '^HOST=' "\$APP_DIR/.env.local" | tail -n1 | cut -d'=' -f2 | tr -d '[:space:]' || true)"
  [[ -n "\$ENV_PORT" ]] && APP_PORT="\$ENV_PORT"
  [[ -n "\$ENV_HOST" ]] && APP_HOST="\$ENV_HOST"
fi

CHECK_HOST="127.0.0.1"
[[ "\$APP_HOST" != "0.0.0.0" && "\$APP_HOST" != "::" && -n "\$APP_HOST" ]] && CHECK_HOST="\$APP_HOST"
URL="http://\${CHECK_HOST}:\${APP_PORT}"
LOG_FILE="\$APP_DIR/data/server.log"
PID_FILE="\$APP_DIR/data/server.pid"
STAMP_FILE="\$APP_DIR/data/server.build-mtime"
mkdir -p "\$APP_DIR/data"

build_mtime() {
  if [[ -f "\$APP_DIR/dist/server.cjs" ]]; then
    stat -c %Y "\$APP_DIR/dist/server.cjs" 2>/dev/null || stat -f %m "\$APP_DIR/dist/server.cjs" 2>/dev/null || true
  fi
}

check_health() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --max-time 2 "\$URL/api/health" >/dev/null 2>&1
  else
    "\$NODE_BIN" -e "fetch('\$URL/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1
  fi
}

stop_server() {
  local stopped=false
  if [[ -f "\$PID_FILE" ]]; then
    local pid
    pid="\$(cat "\$PID_FILE" 2>/dev/null || true)"
    if [[ -n "\$pid" ]] && kill -0 "\$pid" 2>/dev/null; then
      kill "\$pid" 2>/dev/null || true
      stopped=true
    fi
  fi
  if command -v pkill >/dev/null 2>&1; then
    if pkill -f "\$APP_DIR/dist/server.cjs" 2>/dev/null; then
      stopped=true
    fi
  fi
  rm -f "\$PID_FILE" "\$STAMP_FILE"
  if [[ "\$stopped" == true ]]; then
    for _ in \$(seq 1 15); do
      if ! check_health; then
        break
      fi
      sleep 0.2
    done
    return 0
  fi
  return 1
}

spawn_detached() {
  if command -v setsid >/dev/null 2>&1; then
    setsid -f "\$@" </dev/null >/dev/null 2>&1
  else
    nohup "\$@" </dev/null >/dev/null 2>&1 &
  fi
}

open_url() {
  if [[ -n "\${DISPLAY:-}\${WAYLAND_DISPLAY:-}" ]]; then
    # Prefer standalone frameless desktop app window in Chromium/Chrome/Edge/Brave
    for browser in google-chrome google-chrome-stable chromium chromium-browser brave-browser microsoft-edge; do
      if command -v "\$browser" >/dev/null 2>&1; then
        spawn_detached "\$browser" --app="\$URL" --new-window
        return 0
      fi
    done
    if command -v xdg-open >/dev/null 2>&1; then
      spawn_detached xdg-open "\$URL"
    fi
  elif command -v open >/dev/null 2>&1; then
    open "\$URL" >/dev/null 2>&1 || true
  fi
}

if [[ "\${1:-}" == "stop" ]]; then
  if stop_server; then
    echo "Sunny Side Up server stopped."
  else
    echo "Sunny Side Up server is not running."
  fi
  exit 0
elif [[ "\${1:-}" == "restart" ]]; then
  stop_server || true
elif [[ "\${1:-}" == "update" ]]; then
  NPM_BIN="\$(dirname "\$NODE_BIN")/npm"
  [[ ! -x "\$NPM_BIN" ]] && NPM_BIN="\$(command -v npm || true)"
  if command -v git >/dev/null 2>&1 && [[ -d "\$APP_DIR/.git" ]]; then
    git -C "\$APP_DIR" pull --ff-only
  fi
  if [[ -n "\$NPM_BIN" && -x "\$NPM_BIN" ]]; then
    "\$NPM_BIN" install --no-audit --no-fund
    "\$NPM_BIN" run build
  else
    echo "Error: npm binary not found." >&2
    exit 1
  fi
  stop_server || true
fi

if check_health && [[ -f "\$APP_DIR/dist/server.cjs" ]]; then
  CUR_MTIME="\$(build_mtime)"
  RUN_MTIME="\$(cat "\$STAMP_FILE" 2>/dev/null || true)"
  if [[ -n "\$CUR_MTIME" && "\$CUR_MTIME" != "\$RUN_MTIME" ]]; then
    echo "Detected updated Sunny Side Up build — restarting server..."
    stop_server || true
  fi
fi

if ! check_health; then
  if [[ ! -f "\$APP_DIR/dist/server.cjs" ]]; then
    NPM_BIN="\$(dirname "\$NODE_BIN")/npm"
    [[ -x "\$NPM_BIN" ]] && "\$NPM_BIN" run build >> "\$LOG_FILE" 2>&1 || true
  fi

  if [[ -f "\$APP_DIR/dist/server.cjs" ]]; then
    if command -v setsid >/dev/null 2>&1; then
      NODE_ENV=production setsid -f "\$NODE_BIN" "\$APP_DIR/dist/server.cjs" </dev/null >"\$LOG_FILE" 2>&1
    else
      NODE_ENV=production nohup "\$NODE_BIN" "\$APP_DIR/dist/server.cjs" </dev/null >"\$LOG_FILE" 2>&1 &
    fi
    sleep 0.3
    SERVER_PID="\$(pgrep -nf "\$APP_DIR/dist/server.cjs" 2>/dev/null || true)"
    [[ -n "\$SERVER_PID" ]] && echo "\$SERVER_PID" > "\$PID_FILE"
    CUR_MTIME="\$(build_mtime)"
    [[ -n "\$CUR_MTIME" ]] && echo "\$CUR_MTIME" > "\$STAMP_FILE"
  fi

  READY=false
  for _ in \$(seq 1 25); do
    if check_health; then
      READY=true
      break
    fi
    sleep 0.4
  done

  if [[ "\$READY" != true ]]; then
    MSG="Sunny Side Up failed to start on \$URL. Check \$LOG_FILE"
    echo "\$MSG" >&2
    command -v notify-send >/dev/null 2>&1 && notify-send "Sunny Side Up Launch Error" "\$MSG" || true
    command -v zenity >/dev/null 2>&1 && zenity --error --text="\$MSG" 2>/dev/null || true
    exit 1
  fi
fi

echo "Sunny Side Up is running at \$URL"
open_url
EOF
chmod +x "$LAUNCHER"
ok "Installed CLI launcher: $LAUNCHER (run 'sunny-side-up', 'stop', 'restart', or 'update')"

# Install Desktop Entry & Icon on Linux desktop environments
if [[ "$(uname -s)" == "Linux" ]]; then
  ICON_SRC="$INSTALL_DIR/public/pwa-512x512.png"
  ICON_DEST_DIR="$HOME/.local/share/icons/hicolor/512x512/apps"
  ICON_NAME="sunny-side-up"
  if [[ -f "$ICON_SRC" ]]; then
    mkdir -p "$ICON_DEST_DIR"
    cp "$ICON_SRC" "$ICON_DEST_DIR/$ICON_NAME.png"
    ICON_PATH="$ICON_DEST_DIR/$ICON_NAME.png"
  else
    ICON_PATH="utilities-system-monitor"
  fi

  APPS_DIR="$HOME/.local/share/applications"
  mkdir -p "$APPS_DIR"
  DESKTOP_CONTENT="[Desktop Entry]
Version=1.0
Type=Application
Name=Sunny Side Up
GenericName=Solar Inverter Telemetry Monitor
Comment=Monitor PowMr 24V 3000W & Hybrid Solar Inverters via USB, ESP32, or Local SQLite
Exec=\"$LAUNCHER\"
Path=$INSTALL_DIR
Icon=$ICON_PATH
Terminal=false
Categories=Utility;Science;Engineering;
StartupNotify=false
"
  printf "%s" "$DESKTOP_CONTENT" > "$APPS_DIR/sunny-side-up.desktop"
  chmod +x "$APPS_DIR/sunny-side-up.desktop"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
  ok "Registered application menu shortcut: $APPS_DIR/sunny-side-up.desktop"

  DESKTOP_DIR=""
  if command -v xdg-user-dir >/dev/null 2>&1; then
    DESKTOP_DIR="$(xdg-user-dir DESKTOP 2>/dev/null || true)"
  fi
  [[ -z "$DESKTOP_DIR" && -d "$HOME/Desktop" ]] && DESKTOP_DIR="$HOME/Desktop"

  if [[ -n "$DESKTOP_DIR" && -d "$DESKTOP_DIR" ]]; then
    DESKTOP_FILE="$DESKTOP_DIR/SunnySideUp.desktop"
    printf "%s" "$DESKTOP_CONTENT" > "$DESKTOP_FILE"
    chmod +x "$DESKTOP_FILE"
    if command -v gio >/dev/null 2>&1; then
      gio set "$DESKTOP_FILE" metadata::trusted true 2>/dev/null || true
      if command -v sha256sum >/dev/null 2>&1; then
        CHECKSUM="$(sha256sum "$DESKTOP_FILE" | awk '{print $1}')"
        gio set -t string "$DESKTOP_FILE" metadata::xfce-exe-checksum "$CHECKSUM" 2>/dev/null || true
      fi
    fi
    ok "Created Desktop icon: $DESKTOP_FILE"
  fi
fi

# 7. USB Serial dialout hint on Linux (non-blocking)
if [[ "$(uname -s)" == "Linux" ]] && command -v id >/dev/null 2>&1; then
  if ! id -nG 2>/dev/null | grep -qwE 'dialout|uucp'; then
    warn "USB Printer Cable tip: If /dev/ttyUSB0 gives permission denied, run:"
    printf "    ${DIM}sudo usermod -aG dialout \$USER${RESET}  (then log out and back in)\n"
  fi
fi

# 8. Start server cleanly (unless --no-start)
APP_URL="http://127.0.0.1:$PORT"
if [[ "$NO_START" == false ]]; then
  PID_FILE="$INSTALL_DIR/data/server.pid"
  LOG_FILE="$INSTALL_DIR/data/server.log"
  STAMP_FILE="$INSTALL_DIR/data/server.build-mtime"

  # Stop previous instance (PID file or stray process matching dist/server.cjs)
  STOPPED_ANY=false
  if [[ -f "$PID_FILE" ]]; then
    OLD_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
    if [[ -n "$OLD_PID" ]] && kill -0 "$OLD_PID" 2>/dev/null; then
      kill "$OLD_PID" 2>/dev/null || true
      STOPPED_ANY=true
    fi
  fi
  if command -v pkill >/dev/null 2>&1; then
    if pkill -f "$INSTALL_DIR/dist/server.cjs" 2>/dev/null; then
      STOPPED_ANY=true
    fi
  fi
  rm -f "$PID_FILE" "$STAMP_FILE"
  if [[ "$STOPPED_ANY" == true ]]; then
    for _ in $(seq 1 15); do
      if command -v curl >/dev/null 2>&1; then
        curl -fsS --max-time 1 "$APP_URL/api/health" >/dev/null 2>&1 || break
      else
        sleep 0.5
        break
      fi
      sleep 0.2
    done
  fi

  if [[ "$DEV_MODE" == true ]]; then
    log "Starting development server on $APP_URL..."
    nohup npm run dev > "$LOG_FILE" 2>&1 &
    echo $! > "$PID_FILE"
  else
    log "Starting Sunny Side Up server on $APP_URL..."
    if command -v setsid >/dev/null 2>&1; then
      NODE_ENV=production setsid -f "$RESOLVED_NODE" "$INSTALL_DIR/dist/server.cjs" </dev/null >"$LOG_FILE" 2>&1
    else
      NODE_ENV=production nohup "$RESOLVED_NODE" "$INSTALL_DIR/dist/server.cjs" </dev/null >"$LOG_FILE" 2>&1 &
    fi
    sleep 0.3
    SERVER_PID="$(pgrep -nf "$INSTALL_DIR/dist/server.cjs" 2>/dev/null || true)"
    [[ -n "$SERVER_PID" ]] && echo "$SERVER_PID" > "$PID_FILE"
    STAMP_MTIME="$(stat -c %Y "$INSTALL_DIR/dist/server.cjs" 2>/dev/null || stat -f %m "$INSTALL_DIR/dist/server.cjs" 2>/dev/null || true)"
    [[ -n "$STAMP_MTIME" ]] && echo "$STAMP_MTIME" > "$STAMP_FILE"
  fi

  READY=false
  for _ in $(seq 1 30); do
    if command -v curl >/dev/null 2>&1 && curl -fsS "$APP_URL/api/health" >/dev/null 2>&1; then
      READY=true
      break
    fi
    sleep 0.5
  done

  if [[ "$READY" == true ]]; then
    ok "Server verified healthy at $APP_URL"
    if [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
      if command -v xdg-open >/dev/null 2>&1; then
        nohup xdg-open "$APP_URL" >/dev/null 2>&1 &
      fi
    elif command -v open >/dev/null 2>&1; then
      open "$APP_URL" >/dev/null 2>&1 || true
    fi
  else
    warn "Server launched in background; check logs at $LOG_FILE if it is still starting."
  fi
fi

printf "\n${GREEN}========================================================${RESET}\n"
printf "${GREEN}☀  Sunny Side Up is ready!${RESET}\n"
printf "   Dashboard URL : ${CYAN}%s${RESET}\n" "$APP_URL"
printf "   Install Path  : %s\n" "$INSTALL_DIR"
printf "   Config File   : %s\n" "$ENV_FILE"
printf "   Launcher Cmd  : sunny-side-up  (stop | restart | update)\n"
if [[ ":$PATH:" != *":$HOME/.local/bin:"* ]]; then
  printf "   ${YELLOW}Note:${RESET} Add ~/.local/bin to PATH or run: %s\n" "$LAUNCHER"
fi
printf "${GREEN}========================================================${RESET}\n\n"
