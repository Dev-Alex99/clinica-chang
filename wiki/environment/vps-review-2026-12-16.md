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
