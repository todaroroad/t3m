#!/usr/bin/env bash
set -euo pipefail

mode="${1:-}"
if [[ -z "$mode" ]]; then
  echo "Usage: $0 <install|package>" >&2
  exit 2
fi

run_with_retry() {
  local max_attempts="$1"
  local delay_sec="$2"
  shift 2
  local attempt=1
  while true; do
    local exit_code=0
    "$@" || exit_code=$?
    if (( exit_code == 0 )); then
      return 0
    fi
    if (( attempt >= max_attempts )); then
      echo "ERROR: Command failed after ${max_attempts} attempts (exit ${exit_code}): $*" >&2
      return "$exit_code"
    fi
    echo "WARN: Attempt ${attempt}/${max_attempts} failed (exit ${exit_code}); retrying in ${delay_sec}s..." >&2
    sleep "$delay_sec"
    attempt=$((attempt + 1))
  done
}

detach_stale_t3m_volumes() {
  if ! command -v hdiutil >/dev/null 2>&1; then
    return 0
  fi
  local vol
  for vol in /Volumes/T3M*; do
    if [[ -d "$vol" ]]; then
      echo "Detaching stale volume before retry: $vol" >&2
      hdiutil detach -force "$vol" >/dev/null 2>&1 || true
    fi
  done
}

INSTALL_RETRY_DELAY_SEC="${CI_MACOS_INSTALL_RETRY_DELAY_SEC:-8}"
PACKAGE_RETRY_DELAY_SEC="${CI_MACOS_PACKAGE_RETRY_DELAY_SEC:-12}"

case "$mode" in
  install)
    run_with_retry 3 "${INSTALL_RETRY_DELAY_SEC}" vp install \
      --filter=@t3tools/desktop... \
      --filter=t3... \
      --filter=@t3tools/scripts...
    ;;

  package)
    : "${RELEASE_VERSION:?RELEASE_VERSION is required}"
    node scripts/update-release-package-versions.ts "${RELEASE_VERSION}"

    package_attempt=1
    max_package_attempts=3
    while true; do
      detach_stale_t3m_volumes
      rm -rf release
      exit_code=0
      vp run dist:desktop:artifact \
        --platform mac \
        --target dmg \
        --arch arm64 \
        --build-version "${RELEASE_VERSION}" \
        --skip-build \
        --verbose || exit_code=$?
      if (( exit_code == 0 )); then
        break
      fi
      if (( package_attempt >= max_package_attempts )); then
        echo "ERROR: macOS packaging failed after ${max_package_attempts} attempts (exit ${exit_code})." >&2
        exit "$exit_code"
      fi
      echo "WARN: macOS packaging attempt ${package_attempt}/${max_package_attempts} failed (exit ${exit_code}); cleaning up and retrying in ${PACKAGE_RETRY_DELAY_SEC}s..." >&2
      detach_stale_t3m_volumes
      sleep "${PACKAGE_RETRY_DELAY_SEC}"
      package_attempt=$((package_attempt + 1))
    done

    rm -rf release-mac-publish
    mkdir -p release-mac-publish
    ls -la release/

    dmg_name="T3M-${RELEASE_VERSION}-arm64.dmg"
    zip_name="T3M-${RELEASE_VERSION}-arm64.zip"
    for required in "release/${dmg_name}" "release/${zip_name}" "release/latest-mac.yml"; do
      if [[ ! -f "$required" ]]; then
        echo "ERROR: Required macOS artifact missing: $required" >&2
        exit 1
      fi
    done

    shopt -s nullglob
    for f in release/*.dmg release/*.zip release/*.blockmap release/latest-mac.yml; do
      cp "$f" release-mac-publish/
    done

    echo "=== Staged macOS artifacts ==="
    ls -lh release-mac-publish/
    echo "=== Generated latest-mac.yml ==="
    cat release-mac-publish/latest-mac.yml
    ;;

  *)
    echo "Unknown mode: $mode (expected install or package)" >&2
    exit 2
    ;;
esac
