# ops

Keeps the apps recoverable when the Mac mini goes down:

- **UptimeRobot** watches `https://<app>.visheshk.org/healthz` from outside and alerts you.
- **Litestream** streams the three SQLite databases to **Cloudflare R2** as they change.
- **Healthchecks.io** alerts you when the hourly restore test of those backups fails or stops.
- A **cold standby** Mac can take over in about 15 minutes with `ops/standby/failover.sh`.

| File | Runs on | What it does |
| ---- | ------- | ------------ |
| `litestream.yml` | both | Which databases go where in R2 |
| `litestream.sh` | both | Runs litestream with `~/.config/ta/ops.env` loaded |
| `install-litestream.sh` | both | Installs pinned Litestream to `~/.local/bin` |
| `litestream-check.sh` | both | Restores each backup to a temp dir and compares it with the live database |
| `backup-check.sh` | mini | Hourly `litestream-check.sh` that pings Healthchecks.io |
| `restore-from-standby.sh` | mini | Failback: take the standby's databases from R2 |
| `standby/failover.sh` | standby | Take over from the mini |
| `standby/failback.sh` | standby | Hand back to the mini |
| `standby/stop.sh` | standby | Pause serving (sites go down) without losing writes |
| `standby/start.sh` | standby | Resume serving after `stop.sh` or a reboot |

## What is and isn't backed up

| Data | Where it lives | On failover |
| ---- | -------------- | ----------- |
| `auth.db`, `hw/courses.db`, `grade/grade.db` | SQLite | Restored from R2, at most a second or so behind |
| Student repos | GitHub | Unaffected |
| `grade-data/repos` | Clones of GitHub repos | Re-cloned on demand |
| `hw-data/workspaces` | Server-side working copies | **Edits not yet committed are lost**; students clone again |
| Live poll sessions | Memory | Lost (they don't survive a restart either) |
| Access logs | `~/Documents/*-data/access.log` | Not copied; the dash starts fresh |

R2 keeps two separate copies: `primary/` (written by the mini) and `standby/` (written by the standby while it's serving). Neither machine ever writes the other's.

## One-time setup

### 1. Cloudflare R2

1. Cloudflare dashboard → R2 → create a bucket, e.g. `ta-backups`. No public access.
2. R2 → Manage API tokens → create a token with **Object Read & Write** on that bucket only. Note the access key ID, secret, and the S3 endpoint `https://<account-id>.r2.cloudflarestorage.com`.
3. Add repo secrets (Settings → Secrets → Actions, `production` environment): `R2_BUCKET`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`.
4. Run **Serve - All** (or **Serve litestream**). It installs Litestream on the mini, writes `~/.config/ta/ops.env` and starts the `litestream` pm2 process.
5. On the mini, after a minute: `ops/litestream-check.sh` (in the deploy checkout). Every table should match.

The free tier (10 GB, 1M writes/month) covers this comfortably.

### 2. UptimeRobot

Create one **Keyword** monitor per app (free plan, 5-minute interval):

| Monitor | URL | Keyword |
| ------- | --- | ------- |
| auth | `https://auth.visheshk.org/healthz` | `ok` |
| poll | `https://poll.visheshk.org/healthz` | `ok` |
| code | `https://code.visheshk.org/healthz` | `ok` |
| hw | `https://hw.visheshk.org/healthz` | `ok` |
| grade | `https://grade.visheshk.org/healthz` | `ok` |
| dash | `https://dash.visheshk.org/healthz` | `ok` |

`/healthz` is answered by the shared router before the auth check, so it needs no login. When the mini or its network is down, Cloudflare returns an error page instead, so the keyword check fails. Add the UptimeRobot phone app as an alert contact for push notifications. These alerts come from outside, unlike the `launchd/` monitor, which can't report its own Mac going dark.

### 3. Backup alert (Healthchecks.io)

UptimeRobot only proves the apps are up. `backup-check.sh` proves the backup works: every hour (at :17) the mini restores all three databases from R2, checks them and compares row counts with the live ones, then pings Healthchecks.io. You're alerted when a check fails, or when pings stop arriving (mini, pm2 or the job down).

1. Sign up at healthchecks.io (free) and add a check named `ta backups`: **Period 1 hour, Grace 30 minutes**.
2. Copy its ping URL (`https://hc-ping.com/<uuid>`) into the repo secret `BACKUP_PING_URL`.
3. Under Integrations, add email and/or the mobile app.
4. Re-run **Serve litestream**. It runs the first check right away, so the check should turn green within a minute.

A failure alert includes the check's output; Healthchecks shows it under the check's events. To run the check by hand on the mini: `ops/backup-check.sh`. In `pm2 ls`, `backup-check` shows as stopped between runs; that's expected.

### 4. Standby Mac

Do this once, then again whenever you check that failover still works (see below).

1. Install Node 22, `pm2` (`npm i -g pm2`), Docker Desktop and `cloudflared` (`brew install cloudflared`).
2. `cloudflared tunnel login` (pick `visheshk.org`), then `cloudflared tunnel create ta-standby`.
3. Copy `ops/standby/standby.env.example` → `~/.config/ta/standby.env` and `ops/standby/ops.env.example` → `~/.config/ta/ops.env`; fill both in and `chmod 600` them. `PRIMARY_TUNNEL` is the mini's tunnel name (`cloudflared tunnel list`).
4. `ops/install-litestream.sh`, then `REPLICA_ROOT=primary ops/litestream-check.sh` to prove this Mac can read the mini's backup.

**Don't register the standby as a GitHub Actions runner.** The workflows use `runs-on: self-hosted`, so deploys would land on it at random.

## Runbook

### The mini is down

1. Check it really is down (UptimeRobot alert, can't SSH or ping it). If it's only a reboot, give it five minutes.
2. On the standby Mac: `ops/standby/failover.sh` (from any checkout of this repo). It restores the databases, installs and starts every app from its own checkout in `~/ta-standby`, starts the `ta-standby` tunnel and repoints DNS. UptimeRobot should go green within a few minutes.
3. Keep the standby awake and on power (`caffeinate -s &`).

To pause the standby, e.g. before closing the lid, run `ops/standby/stop.sh`. It stops the tunnel and apps and waits until R2 has every write. Every site is down until you run `ops/standby/start.sh`, which also brings everything back after a reboot. Don't rerun `failover.sh` to resume: it restores the mini's older backup over the standby's newer data.

Logins survive: the JWT secret and `auth.db` are the same, and cookies are scoped to `.visheshk.org`.

### The mini is back

1. On the mini: `pm2 stop all`. It got no traffic (DNS points at the standby), but its background jobs, like hw's invite sweep, shouldn't run on both machines.
2. On the standby: `ops/standby/failback.sh`. It stops the apps, waits until R2 has every write, then prompts you.
3. On the mini, when prompted: `ops/restore-from-standby.sh`. It restores from `standby/`, restarts everything and checks the `primary/` backup.
4. Back on the standby, press Enter. DNS goes back to the mini's tunnel and the standby shuts down.

If `restore-from-standby.sh` reports that `primary/` doesn't match, delete the `primary/` prefix in the R2 dashboard, `pm2 restart litestream`, and rerun `ops/litestream-check.sh`.

### Practice

Fail over and back once a term, at a quiet time, so you know it works before you need it. Run `ops/litestream-check.sh` on the mini now and then: a backup you haven't restored isn't a backup.

## Notes

- The mini's tunnel is whatever it already runs; failover doesn't touch it. Failover only changes which tunnel the six DNS records point to, so whichever machine DNS points to is the one serving.
- If the mini's tunnel hostnames were set up in the Zero Trust dashboard rather than with `cloudflared tunnel route dns`, failback still works: it rewrites the same CNAME records.
- The standby pulls the code-runner images (`gcc`, `swift`, …) on first use, so the first run of each language is slow. Run `docker pull` on them ahead of time if that matters.
