# VPS review, 2026-12-16 (read-only)

Review requested by Alejandro. Nothing on the server was changed.

## Findings

- **Resources.** The VPS has 1 vCPU, 3.8 GB RAM (about 2.1 GB available), 36 of 48 GB disk free and 2 GB swap (388 MB in use). Load average was 0.3.
- **Kernel.** The running kernel is 6.8.0-147, and 6.8.0-155 is installed. `/var/run/reboot-required` has been pending through several kernel and libc6 updates; uptime was 53 days.
- **Packages.** 58 packages can be upgraded, Docker among them (29.7.2 → 29.10.2). `unattended-upgrades` is enabled, but it does not upgrade Docker, and it does not reboot.
- **SSH.** `PermitRootLogin yes` and `PasswordAuthentication yes`, and fail2ban is not active. Only one failed password was logged in the previous 24 h, so the provider probably filters part of the traffic.
- **Coolify.** The Coolify panel (4.7.11) is published on port 8000 over **plain HTTP**. The API URL in `~/.config/curadesk/coolify.env` uses `http://<ip>:8000`, so the API token and the panel password travel unencrypted. This adds to the earlier recommendation to rotate the token.
- **Exposed ports.** Ports 6001 and 6002 (Coolify realtime and terminal) are open to the internet. Port 8080 (the proxy) is not reachable from outside.
- **Docker hygiene.** Log rotation is configured (10m × 3), journald uses 110 MB and 1.1 GB of old images could be reclaimed. Everything is in order.
- **Time.** The server clock runs in UTC and is synchronized.

## Proposal (awaiting Alejandro)

1. A maintenance window outside clinic hours to upgrade the packages, Docker included, and reboot. Every app on the VPS restarts, justdental and evolution-api included, so their owner has to agree.
2. Serve Coolify through Traefik over HTTPS at its own subdomain, close ports 8000, 6001 and 6002 to the internet, then rotate the API token.
3. SSH: `PermitRootLogin prohibit-password` and `PasswordAuthentication no`, after confirming key access. Coolify uses its own key, so it keeps working. Then install fail2ban.

## Done on 2026-12-16 (~11:15 Bahia), with Alejandro's approval ("si todo")

- **SSH.** No password login appeared in 60 days of logs; every login used a key. Added `/etc/ssh/sshd_config.d/00-hardening.conf`, which sorts first, so its values win: `PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PermitRootLogin prohibit-password`, `MaxAuthTries 3`. The previous directory was saved to `/root/sshd_config.d.bak-20261216`. Checked afterwards: a new key login works, and a password login is refused.
- **fail2ban.** Installed with an `sshd` jail in `/etc/fail2ban/jail.local`: ban 1 h, increasing for repeat offenders, after 5 failures in 10 min. Ubuntu 24.04 names the unit `ssh.service`, while the default journal filter looks for `sshd.service` and so matched nothing. The jail now sets `journalmatch = _SYSTEMD_UNIT=ssh.service + _COMM=sshd`. `fail2ban-regex` matched 893 attack lines in the existing journal, and a deliberately failed login was counted.
- **Maintenance window.** Package upgrade and reboot scheduled for 22:07 Bahia the same day.
- **Coolify over HTTPS.** Blocked: no DNS record for `coolify.curadesk.com.br` exists yet.

## Coolify over HTTPS, 2026-12-16 (~15:30 Bahia)

- **Domain.** Alejandro created the DNS record `A coolify` at Hostinger and set the Coolify instance domain to `https://coolify.curadesk.com.br`. Traefik serves it with a Let's Encrypt certificate and routes `/app/` and `/terminal/ws` to `coolify:6001` and `coolify:6002` over the Docker network.
- **Ports closed.** The published ports 8000, 6001 and 6002 are no longer reachable from the internet. The rules are `DOCKER-USER` drops on `eth0`, matched with `conntrack --ctorigdstport`, in a `BEGIN/END CURADESK COOLIFY PORTS` block of `/etc/ufw/after.rules` and `after6.rules`, so they survive reboots. Backups of both files are in `/root/*.bak-20261216`. The `ufw allow 8000/tcp` rule was removed.
- **Checks.** The three ports time out from outside. The HTTPS panel, the API and app health all work.
- **API helper.** `~/.config/curadesk/coolify.env` now points at the HTTPS URL; the previous file is `coolify.env.bak-20261216`. The helper lives durably in `research/tools/coolify_lib.py`, outside the repo, in Claude's project notes.
- **Next steps.** Rotate the API token, since it travelled over plain HTTP (done and verified on deploy `9e9aa71`, 2026-12-16 ~21:45 Bahia; see `wiki/decisions/doctor-first-program.md`). After tonight's reboot, check that the `DOCKER-USER` rules are still in place (verified below).

## Maintenance window, 2026-12-16 22:07–22:20 Bahia

- **Upgrade and reboot.** Baseline: 11 containers, all with a restart policy. The upgrade ran detached through `systemd-run`, logged to `/root/maint-20261216.log`: 73 packages upgraded and none removed. Docker went from 29.7.2 to 29.10.2. Only `cloud-init` was held back, as a phased update. The server was then rebooted.
- **After the reboot:**
  - kernel `6.8.0-155-generic`, and `/var/run/reboot-required` is gone;
  - all 11 containers came back by themselves, healthy where they have a healthcheck; this includes Coolify, justdental (`knpiqeme…`), the other project (`fzkhhxq3…`) and evolution-api;
  - fail2ban is active and sshd still refuses passwords;
  - the `DOCKER-USER` drops survived on both IPv4 and IPv6, so 8000 and 6001 stay blocked from outside;
  - the HTTPS panel and the app's `/api/health` worked, with `rlsEnforced:true`.
- **Backup failure on boot.** The backup sidecar started before Postgres was accepting connections, so `pg_dump` got "Connection refused" and `backup.status` went to `failed`, with the next try an hour later. Restart policies ignore `depends_on`. Fixed in `develop@170c4f3`: `docker/backup.sh` now waits up to 5 minutes for `pg_isready` before every run. Production was deployed at `170c4f3`, without e2e because only the backup script changed. The next run logged `completed (local and off-site)` and health showed backup ok.
