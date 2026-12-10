# blogspro-web-vps nginx (serves blogspro.in)

Cloudflare sends blogspro.in to `blogspro-web-vps` (public 140.245.1.238, private 10.0.0.159). These files are the
live copies of what this repository is responsible for on that box. The rest of its nginx config (site block,
Authentik snippets, TLS) is not tracked here.

| File | Installed at | Also on |
|---|---|---|
| `blogspro-api-locations.conf` | `/etc/nginx/snippets/blogspro-api-locations.conf` | web VPS only |
| `restart-on-failure.conf` | `/etc/systemd/system/nginx.service.d/restart-on-failure.conf` | web VPS and AI VPS (130.210.53.134) |

## Why: the 9 Dec 2026 outage

nginx was restarted on the web VPS at 06:12 UTC. Its start-up config test looks up every hostname in `proxy_pass`,
and `kundli-api.blogspro.in` failed to resolve at that moment. One failed lookup stops nginx from starting, so the
whole site returned Cloudflare 521 until it was started again by hand at 14:10 UTC. Two changes stop a repeat:

1. **No hostname is looked up at start-up.** The kundli proxy resolves its upstream per request (`resolver` plus a
   variable in `proxy_pass`). If the name fails to resolve, only `/api/kundli/proxy/` returns 502; the site stays up.
   With a variable, nginx sends the URI unchanged, so a `rewrite ... break` strips the prefix the way
   `proxy_pass https://host/;` did. `ipv6=off` because the web VPS has no IPv6 route.
   Rule for any new upstream: use an IP, `127.0.0.1`, or this resolver-plus-variable form, never a bare hostname.
2. **A failed start is retried.** `Restart=on-failure` with `StartLimitIntervalSec=0` retries every 15 s, and this
   also covers a failing `ExecStartPre` config test (checked with a throwaway unit: 3 restarts in 7 s).

## Install

```bash
# from the AI VPS (the web VPS has no public SSH): copy, back up, test, reload
scp deploy/web-vps/nginx/blogspro-api-locations.conf ubuntu@10.0.0.159:/tmp/
ssh ubuntu@10.0.0.159 'sudo cp -p /etc/nginx/snippets/blogspro-api-locations.conf /var/backups/nginx/blogspro-api-locations.conf.$(date -u +%Y%m%dT%H%M%SZ) &&
  sudo install -m 0644 /tmp/blogspro-api-locations.conf /etc/nginx/snippets/ && sudo nginx -t && sudo systemctl reload nginx'

# on each VPS
sudo install -D -m 0644 deploy/web-vps/nginx/restart-on-failure.conf /etc/systemd/system/nginx.service.d/restart-on-failure.conf
sudo systemctl daemon-reload
```

Use `reload`, not `restart`: a reload whose config fails keeps the running workers; a restart stops them first.
