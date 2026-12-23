#!/bin/sh
# Builds MyNotifications.app and installs it in /Applications.
set -e
cd "$(dirname "$0")"
app=dist/MyNotifications.app
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp Info.plist "$app/Contents/"
cp AppIcon.icns "$app/Contents/Resources/"
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos14.0" main.swift -o "$app/Contents/MacOS/MyNotifications"
# A stable identity keeps notification permission across rebuilds. "-" signs ad hoc.
# With several certificates, put SIGN_IDENTITY=<hash> in the git-ignored mac/signing.local.
if [ -z "$SIGN_IDENTITY" ] && [ -f signing.local ]; then . ./signing.local; fi
identity=${SIGN_IDENTITY:-$(security find-identity -v -p codesigning | awk '/Apple Development/ {print $2; exit}')}
codesign --force --options runtime --sign "${identity:--}" "$app"
pkill -x MyNotifications || true
# Opening the new copy fails while the old one is still quitting.
while pgrep -xq MyNotifications; do sleep 0.2; done
rm -rf /Applications/MyNotifications.app
cp -R "$app" /Applications/
open /Applications/MyNotifications.app
