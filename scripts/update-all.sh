#!/usr/bin/env bash
set -euo pipefail

# One-command updater for Sunny Side Up on Linux:
#   1. Local install.sh desktop icon & server (git pull + rebuild/restart)
#   2. Tauri desktop app (.deb / .AppImage) from GitHub Releases
#   3. ESP32-S3-N16R8 OTA firmware (checksum-verified upload to /update)

REPO="pitcockchris79/Cito-s-Sunny-Side-Up"
TAG=""
ESP32_IP="${ESP32_IP:-}"
OTA_PASS="${OTA_PASS:-sunnysideup}"
FORCE_TAURI=false
SKIP_LOCAL=false
SKIP_TAURI=false
SKIP_OTA=false

usage() {
  cat <<'EOF'
Usage: update-all.sh [options]

Updates all Sunny Side Up components on a Linux machine:
  1. Local install.sh desktop icon & server
  2. Tauri desktop app (.deb / .AppImage) from GitHub Releases
  3. ESP32-S3-N16R8 OTA firmware via http://<esp32-host>/update

Options:
  --tag <vX.Y.Z>       Release tag to download (default: latest)
  --esp32-ip <host>    ESP32-S3 IP or hostname (overrides ESP32_IP and mDNS)
  --ota-pass <pass>    ESP32-S3 OTA password for user "admin" (default: $OTA_PASS or "sunnysideup")
  --tauri              Install/upgrade the Tauri .deb even if not previously detected
  --skip-local         Skip updating the local install.sh server & desktop icon
  --skip-tauri         Skip updating the Tauri desktop app
  --skip-ota           Skip downloading/flashing the ESP32-S3 OTA firmware
  -h, --help           Show this help message and exit
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tag)
      [[ $# -ge 2 ]] || { echo "Error: --tag requires a value" >&2; exit 1; }
      TAG="$2"
      shift 2
      ;;
    --esp32-ip)
      [[ $# -ge 2 ]] || { echo "Error: --esp32-ip requires a value" >&2; exit 1; }
      ESP32_IP="$2"
      shift 2
      ;;
    --ota-pass)
      [[ $# -ge 2 ]] || { echo "Error: --ota-pass requires a value" >&2; exit 1; }
      OTA_PASS="$2"
      shift 2
      ;;
    --tauri)
      FORCE_TAURI=true
      shift
      ;;
    --skip-local)
      SKIP_LOCAL=true
      shift
      ;;
    --skip-tauri)
      SKIP_TAURI=true
      shift
      ;;
    --skip-ota)
      SKIP_OTA=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/sunny-side-up-update.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

log() {
  printf '\n==> %s\n' "$1"
}

warn() {
  printf 'WARNING: %s\n' "$1" >&2
}

detect_app_dir() {
  if [[ -f "$PWD/install.sh" && -f "$PWD/package.json" ]]; then
    echo "$PWD"
    return 0
  fi

  local script_path="${BASH_SOURCE[0]:-}"
  if [[ -n "$script_path" && -f "$script_path" ]]; then
    local script_dir parent_dir
    script_dir="$(cd "$(dirname "$script_path")" && pwd)"
    parent_dir="$(cd "$script_dir/.." && pwd)"
    if [[ -f "$parent_dir/install.sh" && -f "$parent_dir/package.json" ]]; then
      echo "$parent_dir"
      return 0
    fi
  fi

  if command -v sunny-side-up >/dev/null 2>&1; then
    local launcher_path parsed_dir
    launcher_path="$(command -v sunny-side-up)"
    parsed_dir="$(grep -E '^APP_DIR=' "$launcher_path" 2>/dev/null | head -n1 | cut -d'=' -f2- | sed -E 's/^["'\'']|["'\'']$//g' || true)"
    if [[ -n "$parsed_dir" && -f "$parsed_dir/install.sh" && -f "$parsed_dir/package.json" ]]; then
      echo "$parsed_dir"
      return 0
    fi
  fi

  local candidate
  for candidate in "$HOME/Cito-s-Sunny-Side-Up" "$HOME/SunnySideUp" "$HOME/sunny-side-up"; do
    if [[ -f "$candidate/install.sh" && -f "$candidate/package.json" ]]; then
      echo "$candidate"
      return 0
    fi
  done

  return 1
}

RELEASE_JSON=""
fetch_release_metadata() {
  if [[ -n "$RELEASE_JSON" ]]; then
    return 0
  fi
  local api_url
  if [[ -n "$TAG" ]]; then
    api_url="https://api.github.com/repos/${REPO}/releases/tags/${TAG}"
  else
    api_url="https://api.github.com/repos/${REPO}/releases/latest"
  fi
  RELEASE_JSON="$TMP_DIR/release.json"
  if ! curl -fsSL -H "Accept: application/vnd.github+json" "$api_url" -o "$RELEASE_JSON"; then
    warn "Failed to fetch release metadata from ${api_url}"
    RELEASE_JSON=""
    return 1
  fi
  return 0
}

find_asset_url() {
  local mode="$1"
  [[ -n "$RELEASE_JSON" && -f "$RELEASE_JSON" ]] || return 1
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$RELEASE_JSON" "$mode" <<'PY'
import json, sys
with open(sys.argv[1], "r", encoding="utf-8") as fh:
    data = json.load(fh)
mode = sys.argv[2]
for asset in data.get("assets", []):
    name = asset.get("name", "")
    url = asset.get("browser_download_url", "")
    if mode == "deb" and name.endswith("_amd64.deb"):
        print(url)
        break
    elif mode == "appimage" and name.endswith("_amd64.AppImage"):
        print(url)
        break
    elif mode == "fw" and name == "sunny-side-up-esp32s3-n16r8-ota.bin":
        print(url)
        break
    elif mode == "sha" and name == "SHA256SUMS.txt":
        print(url)
        break
    elif mode == "tag":
        print(data.get("tag_name", ""))
        break
PY
  elif command -v jq >/dev/null 2>&1; then
    case "$mode" in
      deb)      jq -r '.assets[] | select(.name | endswith("_amd64.deb")) | .browser_download_url' "$RELEASE_JSON" | head -n1 ;;
      appimage) jq -r '.assets[] | select(.name | endswith("_amd64.AppImage")) | .browser_download_url' "$RELEASE_JSON" | head -n1 ;;
      fw)       jq -r '.assets[] | select(.name == "sunny-side-up-esp32s3-n16r8-ota.bin") | .browser_download_url' "$RELEASE_JSON" | head -n1 ;;
      sha)      jq -r '.assets[] | select(.name == "SHA256SUMS.txt") | .browser_download_url' "$RELEASE_JSON" | head -n1 ;;
      tag)      jq -r '.tag_name // ""' "$RELEASE_JSON" ;;
    esac
  else
    warn "Neither python3 nor jq is installed; cannot parse GitHub release metadata."
    return 1
  fi
}

# ---------------------------------------------------------------------------
# Part 1 — Local install.sh desktop icon & server
# ---------------------------------------------------------------------------
if [[ "$SKIP_LOCAL" == true ]]; then
  log "Skipping Part 1: local install.sh desktop icon & server (--skip-local)"
else
  log "Part 1/3: Local install.sh desktop icon & server"
  if APP_DIR="$(detect_app_dir)"; then
    echo "Detected repository at: $APP_DIR"
    if command -v sunny-side-up >/dev/null 2>&1; then
      sunny-side-up stop || true
    fi
    if command -v pkill >/dev/null 2>&1; then
      pkill -f "$APP_DIR/dist/server.cjs" 2>/dev/null || true
    fi

    if [[ -d "$APP_DIR/.git" ]]; then
      if ! git -C "$APP_DIR" pull --ff-only origin main; then
        warn "git pull --ff-only failed in $APP_DIR (possibly local modifications or diverged branch); continuing with current checkout."
      fi
    else
      warn "$APP_DIR is not a git repository; skipping git pull."
    fi

    bash "$APP_DIR/install.sh"
  else
    echo "Local Sunny Side Up checkout not found; skipping Part 1."
  fi
fi

# ---------------------------------------------------------------------------
# Part 2 — Tauri desktop app (.deb / .AppImage)
# ---------------------------------------------------------------------------
if [[ "$SKIP_TAURI" == true ]]; then
  log "Skipping Part 2: Tauri desktop app (--skip-tauri)"
else
  log "Part 2/3: Tauri desktop app (.deb / .AppImage)"
  OS="$(uname -s)"
  ARCH="$(uname -m)"
  if [[ "$OS" != "Linux" || ( "$ARCH" != "x86_64" && "$ARCH" != "amd64" ) ]]; then
    echo "Skipping Linux x86_64 Tauri auto-update on ${OS} ${ARCH}."
  elif fetch_release_metadata; then
    REL_TAG="$(find_asset_url tag || true)"
    echo "Using release: ${REL_TAG:-${TAG:-latest}}"

    DEB_DETECTED=false
    if [[ -f "/usr/share/applications/Sunny Side Up.desktop" ]] || \
       dpkg-query -W -f='${Status}\n' sunny-side-up 2>/dev/null | grep -q "install ok installed"; then
      DEB_DETECTED=true
    fi

    APPIMAGE_PATHS=()
    for search_dir in "$HOME" "$HOME/Applications" "$HOME/Desktop"; do
      [[ -d "$search_dir" ]] || continue
      while IFS= read -r -d '' found_img; do
        APPIMAGE_PATHS+=("$found_img")
      done < <(find "$search_dir" -maxdepth 1 -type f -name "Sunny.Side.Up*.AppImage" -print0 2>/dev/null || true)
    done

    UPDATED_TAURI=false

    if [[ ( "$DEB_DETECTED" == true || "$FORCE_TAURI" == true ) ]] && command -v dpkg >/dev/null 2>&1; then
      DEB_URL="$(find_asset_url deb || true)"
      if [[ -n "$DEB_URL" ]]; then
        DEB_FILE="$TMP_DIR/$(basename "$DEB_URL")"
        echo "Downloading Tauri .deb: $(basename "$DEB_URL")"
        curl -fL --progress-bar "$DEB_URL" -o "$DEB_FILE"
        if command -v pkill >/dev/null 2>&1; then
          pkill -f "Sunny Side Up" 2>/dev/null || true
        fi
        sudo dpkg -i "$DEB_FILE" || sudo apt-get install -f -y
        echo "Installed Tauri desktop package: $(basename "$DEB_FILE")"
        UPDATED_TAURI=true
      else
        warn "No *_amd64.deb asset found in release ${REL_TAG:-${TAG:-latest}}."
      fi
    fi

    if [[ ${#APPIMAGE_PATHS[@]} -gt 0 ]]; then
      APPIMAGE_URL="$(find_asset_url appimage || true)"
      if [[ -n "$APPIMAGE_URL" ]]; then
        NEW_APPIMAGE_TMP="$TMP_DIR/$(basename "$APPIMAGE_URL")"
        echo "Downloading Tauri AppImage: $(basename "$APPIMAGE_URL")"
        curl -fL --progress-bar "$APPIMAGE_URL" -o "$NEW_APPIMAGE_TMP"
        chmod +x "$NEW_APPIMAGE_TMP"
        for old_img in "${APPIMAGE_PATHS[@]}"; do
          target_dir="$(dirname "$old_img")"
          target_path="${target_dir}/$(basename "$APPIMAGE_URL")"
          cp -f "$NEW_APPIMAGE_TMP" "$target_path"
          chmod +x "$target_path"
          if [[ "$old_img" != "$target_path" ]]; then
            rm -f "$old_img"
          fi
          echo "Updated AppImage: $target_path"
        done
        UPDATED_TAURI=true
      else
        warn "No *_amd64.AppImage asset found in release ${REL_TAG:-${TAG:-latest}}."
      fi
    fi

    if [[ "$UPDATED_TAURI" == false && "$DEB_DETECTED" == false && ${#APPIMAGE_PATHS[@]} -eq 0 ]]; then
      echo "Tauri desktop app not detected; re-run with --tauri to install the .deb"
    fi
  else
    warn "Skipping Tauri update because release metadata could not be fetched."
  fi
fi

# ---------------------------------------------------------------------------
# Part 3 — ESP32-S3 OTA firmware flash
# ---------------------------------------------------------------------------
if [[ "$SKIP_OTA" == true ]]; then
  log "Skipping Part 3: ESP32-S3 OTA firmware (--skip-ota)"
else
  log "Part 3/3: ESP32-S3 OTA firmware flash"
  if fetch_release_metadata; then
    FW_URL="$(find_asset_url fw || true)"
    SHA_URL="$(find_asset_url sha || true)"
    if [[ -z "$FW_URL" || -z "$SHA_URL" ]]; then
      warn "ESP32-S3 OTA firmware assets not found in release."
    else
      BIN_PATH="$TMP_DIR/sunny-side-up-esp32s3-n16r8-ota.bin"
      SHA_PATH="$TMP_DIR/SHA256SUMS.txt"
      echo "Downloading sunny-side-up-esp32s3-n16r8-ota.bin and SHA256SUMS.txt..."
      curl -fL --progress-bar "$FW_URL" -o "$BIN_PATH"
      curl -fsSL "$SHA_URL" -o "$SHA_PATH"

      echo "Verifying SHA-256 checksum..."
      (cd "$TMP_DIR" && sha256sum -c SHA256SUMS.txt)

      ESP32_HOST=""
      if [[ -n "$ESP32_IP" ]]; then
        ESP32_HOST="$ESP32_IP"
      elif curl -fsS --connect-timeout 3 "http://sunnysideup-esp32.local/api/status" >/dev/null 2>&1; then
        ESP32_HOST="sunnysideup-esp32.local"
      elif command -v avahi-resolve-host-name >/dev/null 2>&1; then
        RESOLVED_IP="$(avahi-resolve-host-name -4 sunnysideup-esp32.local 2>/dev/null | awk '{print $2}' || true)"
        if [[ -n "$RESOLVED_IP" ]]; then
          ESP32_HOST="$RESOLVED_IP"
        fi
      fi

      REACHABLE=false
      if [[ -n "$ESP32_HOST" ]]; then
        if curl -fsS --connect-timeout 4 "http://${ESP32_HOST}/api/status" >/dev/null 2>&1; then
          REACHABLE=true
        else
          # Fall back to probing /update directly in case /api/status is auth-gated or slower.
          PROBE_CODE="$(curl -sS -o /dev/null -w "%{http_code}" --connect-timeout 4 "http://${ESP32_HOST}/update" 2>/dev/null || echo "000")"
          if [[ "$PROBE_CODE" != "000" ]]; then
            REACHABLE=true
          fi
        fi
      fi

      if [[ "$REACHABLE" == true ]]; then
        echo "ESP32-S3 reachable at http://${ESP32_HOST}"
        HTTP_CODE="$(curl -sS -o /dev/null -w "%{http_code}" --connect-timeout 4 --anyauth -u "admin:${OTA_PASS}" "http://${ESP32_HOST}/update" || echo "000")"
        if [[ "$HTTP_CODE" == "401" && -r /dev/tty ]]; then
          read -rsp "ESP32 OTA password (admin): " OTA_PASS </dev/tty
          echo
        fi

        echo "Uploading firmware to http://${ESP32_HOST}/update ..."
        curl --fail --progress-bar --anyauth -u "admin:${OTA_PASS}" -H "Expect:" \
          -F "firmware=@${BIN_PATH}" \
          "http://${ESP32_HOST}/update"
        echo
        echo "OTA upload complete! ESP32-S3 is rebooting (Wi-Fi and server config in NVS are preserved)."
      else
        SAVE_DIR="$PWD"
        if [[ ! -w "$SAVE_DIR" ]]; then
          SAVE_DIR="$HOME"
        fi
        SAVED_BIN="${SAVE_DIR}/sunny-side-up-esp32s3-n16r8-ota.bin"
        cp -f "$BIN_PATH" "$SAVED_BIN"
        warn "ESP32-S3 was not reachable on the local network."
        echo "Saved verified firmware binary to: $SAVED_BIN"
        echo "Retry OTA upload with:"
        echo "  bash <(curl -fsSL https://raw.githubusercontent.com/${REPO}/main/scripts/update-all.sh) --skip-local --skip-tauri --esp32-ip <IP>"
        echo "Or upload $SAVED_BIN in your browser at: http://<esp32-ip>/update"
      fi
    fi
  else
    warn "Skipping ESP32-S3 OTA step because release metadata could not be fetched."
  fi
fi

log "Done!"
