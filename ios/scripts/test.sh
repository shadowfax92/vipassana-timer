#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ! -d DailyVipassana.xcodeproj ]]; then
    echo "Run ios/scripts/bootstrap.sh first." >&2
    exit 1
fi

name=${DV_SIM:-dv-$(basename "$(dirname "$PWD")")}
if [[ "${DV_BACKGROUND_HOUR:-}" == 1 && -z "${DV_SIM:-}" ]]; then
    name="$name-hour"
fi
type=com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro
# Match the complete name, then pass a UDID to Xcode. An ambiguous name
# must never send a test launch to a different worktree's simulator.
udid=$(xcrun simctl list devices available -j | node -e '
    const [name, type] = process.argv.slice(1)
    const { devices } = JSON.parse(require("node:fs").readFileSync(0))
    const matches = Object.values(devices).flat().filter(d => d.name === name)
    if (matches.length > 1 || (matches.length && matches[0].deviceTypeIdentifier !== type)) {
        console.error("Choose a unique DV_SIM name for an iPhone 17 Pro.")
        process.exit(1)
    }
    if (matches.length) console.log(matches[0].udid)
' "$name" "$type")

if [[ -z "$udid" ]]; then
    # simctl selects the latest installed runtime compatible with this model.
    udid=$(xcrun simctl create "$name" "$type")
fi

echo "Testing on $name ($udid)"
# Let first-boot migration and SpringBoard finish before XCTest installs the app.
xcrun simctl bootstatus "$udid" -b

# Xcode 26 on newer macOS can lose its Instruments service after launching
# XCTest suspended. Only on that diagnostic, continue a stopped test host or
# runner inside this simulator. Never interrupt a running process or another
# simulator. XCTest still runs all assertions and owns the exit status.
forward_test_output() {
    local line pid
    while IFS= read -r line; do
        printf '%s\n' "$line"
        if [[ "$line" == *'xcodebuild['*"$udid"*'DTServiceHubClient failed to bless service hub for simulator'* ]]; then
            ps -axo pid=,state=,comm= | awk -v device="/CoreSimulator/Devices/$udid/data/Containers/Bundle/Application/" '
                $2 ~ /^T/ && index($0, device) &&
                /\/(DailyVipassana\.app\/DailyVipassana|AppUITests-Runner\.app\/AppUITests-Runner)$/ { print $1 }
            ' | while read -r pid; do
                echo "Resuming suspended test process $pid on $name"
                kill -CONT "$pid"
            done
        fi
    done
}

derived="$PWD/DerivedData"
if [[ "${DV_BACKGROUND_HOUR:-}" == 1 ]]; then
    # This opt-in suite occupies its simulator for an hour. Keep its runner
    # and build products separate from the normal suite in this worktree.
    derived="$derived/BackgroundHour-$udid"
    set -- -only-testing:AppUITests/SittingTests/testBackgroundHour \
        "SWIFT_ACTIVE_COMPILATION_CONDITIONS=\$(inherited) DV_BACKGROUND_HOUR" \
        -test-timeouts-enabled NO "$@"
fi

xcodebuild test -project DailyVipassana.xcodeproj -scheme DailyVipassana \
    -destination "platform=iOS Simulator,id=$udid" -parallel-testing-enabled NO \
    -derivedDataPath "$derived" CODE_SIGNING_ALLOWED=NO "$@" 2>&1 | forward_test_output
