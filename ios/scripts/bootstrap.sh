#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

fail() {
    echo "bootstrap: $*" >&2
    exit 1
}

if ! command -v node >/dev/null || ! command -v npm >/dev/null || ! node -e '
    const [major, minor] = process.versions.node.split(".").map(Number)
    if (major < 22 || (major === 22 && minor < 12)) process.exit(1)
'; then
    fail "Install Node.js 22.12 or newer with npm (brew install node)."
fi
command -v xcodegen >/dev/null || fail "Install XcodeGen (brew install xcodegen)."
if ! xcodebuild -version 2>/dev/null | awk '/^Xcode / { major = int($2) } END { exit major < 26 }' ||
   ! xcrun --sdk iphonesimulator --show-sdk-path >/dev/null 2>&1; then
    fail "Install Xcode 26 or newer with iOS support and select it in Xcode Settings > Locations."
fi

(
    cd ../cloudflare-app
    npm ci --prefer-offline --no-audit --no-fund
    npm run build:native
)
node scripts/copy-audio.mjs
xcrun --sdk macosx swift scripts/icon.swift
xcodegen generate
