#!/bin/bash
set -e
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PLIST_NAME="com.vishesh.pm2-health"

mkdir -p "$HOME/scripts"
cp "$SCRIPT_DIR/pm2-health-check.mjs" "$HOME/scripts/pm2-health-check.mjs"
cp "$SCRIPT_DIR/$PLIST_NAME.plist" "$HOME/Library/LaunchAgents/$PLIST_NAME.plist"

launchctl unload "$HOME/Library/LaunchAgents/$PLIST_NAME.plist" 2>/dev/null || true
launchctl load "$HOME/Library/LaunchAgents/$PLIST_NAME.plist"
echo "Installed and loaded $PLIST_NAME"
