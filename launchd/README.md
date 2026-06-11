# launchd pm2 health monitor

A macOS launchd agent that checks pm2 process health every 60 seconds and sends iMessage alerts on state changes.

## What it monitors

Processes listed in `MONITORED` in `pm2-health-check.mjs`: `auth`, `code`, `grade`, `hw`, `poll`.

Alerts are sent on transitions only (not every check):
- Process not online at first check
- Online -> stopped/errored
- Stopped -> online (recovery)
- Process restarted (uptime reset while online)
- Process gone from pm2

## Install

```sh
bash launchd/install.sh
```

This copies `pm2-health-check.mjs` to `~/scripts/` and the plist to `~/Library/LaunchAgents/`, then loads the agent.

## Verify

```sh
launchctl list | grep pm2-health          # confirm loaded
cat /tmp/com.vishesh.pm2-health.out       # stdout
cat /tmp/com.vishesh.pm2-health.err       # stderr
cat /tmp/pm2-health.json                  # current state
```

## Update

After editing `pm2-health-check.mjs`, re-run `install.sh` to copy the updated script and reload the agent.
