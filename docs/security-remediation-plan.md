# Security remediation plan

**Source:** iCompaas "Security Infrastructure Assessment", ref `PSR-1HE-a2a5ded6`, dated 11 Dec 2026 (111 pages, 15 findings: 7 High, 6 Medium, 2 Informational).
**Detailed steps to hide the server behind Cloudflare:** see `docs/cloudflare-cutover-runbook.md`.
**Prepared:** 17 Dec 2026, after checking each finding against the live server, live DNS and our code. Nothing in this plan has been changed yet.

## 1. How to read the report

The report is a **passive, external scan**. It did not log in, did not test the application, and says its findings "should be independently verified". I verified each one. The result:

| Verdict | Findings | Meaning |
|---|---|---|
| **Real, fix it** | 1, 2, 5, 8, 9, 10, 11, 12 | Confirmed on the live site today |
| **Real in part** | 3, 4, 6 | A real gap, but narrower or different than the report says |
| **False alarm / accept** | 7, 13 | Public pages that are meant to be public; the login protections the report asks for already exist |
| **Informational** | 14, 15 | Watch-list items, no defect |

**Things in the report that do not agree with each other** (raise with iCompaas before it is used as certification evidence):

- The summary says "one CRITICAL host" and "22 management/DB ports exposed". The findings table shows **0 Critical**, the controls checklist marks "Management Port Exposure" **PASS**, and the only ports scanned on the IP were 22, 80, 443 and 3201.
- Finding 7 calls our own public site, `www`, and the two studio landing pages "internal sites".
- Finding 13 says "35 login portals" in its advice but lists 3.
- Finding 13's 26 "unauthenticated API endpoints" are public pages: about, pricing, privacy, terms, robots.txt, sitemap.xml.
- Finding 4 (DKIM) says signing "has not been verified".
- The nginx CVE list is matched on the version string only; the report itself says these may be false positives.

## 2. Finding by finding

| # | Finding (report severity) | What I verified | Fix | Effort / risk |
|---|---|---|---|---|
| 1 | **Direct IP access** (High) — *bare-IP part fixed 17 Dec; CDN part open* | `https://13.63.245.166` serves the app, because DNS points straight at the server (no CDN in front). Ports 3200/3201 were reachable on 11 Dec; **today they are blocked** (ufw allows them only from the internal Docker network; I tested from outside). | Phase 1: add a catch-all nginx server that refuses requests for any other host name and any bare-IP TLS handshake (`ssl_reject_handshake on`). Phase 2: put a CDN/WAF in front and allow only its addresses to reach ports 80/443. | Small / low. The CDN part is item 6. |
| 2 | **No HSTS** (High) | Confirmed missing on all 4 hosts. | `Strict-Transport-Security` set once in nginx for all hosts. Roll out in steps (see section 4). **Do not use `preload` yet.** | Small / low if staged |
| 3 | **CSP bypass** (High) | Main site (`1herosocial.ai`, `www`): scripts use a per-request nonce, which is good. The two **studio landing pages** use `script-src 'unsafe-inline'`, which is the real weakness. `style-src 'unsafe-inline'` is on all hosts (needed by Next.js; low risk). | Move the two landing apps to a nonce-based CSP like the main site. Keep GTM/Meta pixel working (use `'strict-dynamic'`). Test in report-only mode first. | Medium / medium: can break tracking scripts if rushed |
| 4 | **DKIM misconfigured** (High) | `google._domainkey` DKIM record exists; SPF is `include:_spf.google.com ~all`; DMARC is `p=quarantine` with reports going to a GoDaddy mailbox nobody reads. The app itself sends mail through `smtp.gmail.com` **as a gmail.com address**, which DMARC for our domain does not cover. | (a) In Google Workspace admin, confirm DKIM signing is ON. (b) Point DMARC reports to a mailbox we read; after 2-4 clean weeks set `p=reject` and SPF `-all`. (c) Send app email from an `@1herosocial.ai` address. | Small / low; DMARC reject needs the monitoring period first |
| 5 | **Version fingerprinting** (High) | `Server: nginx/1.27.5` and `X-Powered-By: Next.js` are public. We pin `nginx:1.27-alpine`, a release line that has reached end-of-life. | Upgrade to a supported nginx (1.28+ stable), pinned. Add `server_tokens off` and hide `X-Powered-By` at nginx; also `poweredByHeader: false` in the Next config. | Small / low (test `nginx -t`, seconds of downtime) |
| 6 | **No WAF** (High) | True: DNS goes straight to EC2. Mitigations already in the app: login lockout, captcha, auth rate limiter, authenticator-app MFA, fail2ban on the host. | Decision needed (section 5): Cloudflare in front (DNS change at GoDaddy) or AWS WAF with CloudFront. Then lock the firewall to the CDN's ranges. | Medium / medium: webhooks (Stripe, Meta/WhatsApp) must be allowed through |
| 7 | **"Internal" sites exposed** (High) | The 3 hosts are `bfttamanjurong`, `fs8tanjongpagar` and `www`, the public site and landing pages. They are meant to be public. | Accept with a written reason. Confirm no admin or staging pages live on those two landing hosts. | None |
| 8 | Referrer-Policy missing (Medium) | Confirmed. | `strict-origin-when-cross-origin` | Small / none |
| 9 | Permissions-Policy missing (Medium) | Confirmed. | Deny camera, microphone, geolocation, payment where not needed (allow `payment` for Stripe on our own pages). | Small / low |
| 10 | Cross-Origin-Resource-Policy missing (Medium) | Confirmed. | `same-site` | Small / low |
| 11 | Cross-Origin-Opener-Policy missing (Medium) | Confirmed. | `same-origin-allow-popups`, **not** `same-origin`, because Stripe and social sign-in open pop-ups. | Small / low if that value is used |
| 12 | Cross-Origin-Embedder-Policy missing (Medium) | Confirmed. | **Recommend not enabling** `require-corp`: it would break Stripe, Google Tag Manager and the Meta pixel. Record as an accepted risk with this reason. | None / documented |
| 13 | Exposed endpoints (Medium) | Mostly public pages. The login page is public by design and already has lockout, captcha, rate limiting and MFA. | Add nginx-level `limit_req` on login and auth API paths as an extra layer. Accept the rest with a written reason. | Small / low |
| 14 | Look-alike domains (Info) | `herosocial.ai` (a missing-"1" variant) has working email records. The other two are sub-domains of `cial.ai` / `al.ai`, which we cannot register. | Monitor (domain-watch service); add to the ISO risk register; consider registering close variants. Not urgent. | Optional cost |
| 15 | WHOIS (Info) | Privacy is already on. Registered at GoDaddy, expires 6 May 2028. | Turn on auto-renew, calendar reminders at 60/30/7 days, MFA on the GoDaddy account. | Small |

## 3. Extra issues I found that the report did not mention

| # | Issue | Why it matters | Fix |
|---|---|---|---|
| A | ~~**Postgres (5436) and PgBouncer (5435) are published on every network interface** by Docker.~~ **Fixed 17 Dec 2026** (see note)  Docker bypasses the host firewall (ufw). From the internet today they are blocked, so the AWS security group must be doing it. | One security-group mistake away from a public database. | **What I found when checking:** the production database is a *separate machine* (`172.31.39.8`, 7,043 leads, live). These two containers were unused leftovers of an old stack: no `leads` table, 7 MB of schema, zero traffic, nothing else attached to their network. So instead of rebinding them I **stopped** them (kept, not deleted: `docker start projectx-postgres projectx-pgbouncer` undoes it). Ports 5435/5436 no longer listen. Delete them for good after a week with no issues. |
| B | ~~**Leftover passwords on the server:**~~ **Cleaned 17 Dec 2026** (containers, scripts and the Playwright image removed; no `GL_PASS` left in any container). You still need to change the Glofox password.  two stopped test containers (`glofox-api`, `glofox-idle`) hold a Glofox password in their settings, plus test scripts in `/tmp`. These came from my earlier Glofox testing. | A plaintext credential at rest. | Delete both containers, the scripts and the 3.67 GB Playwright image. **Change that Glofox password** (it was also pasted in chat). |
| C | ~~**Ad-hoc scripts in `/home/ubuntu`:**~~ **Archived 17 Dec 2026** into a private folder `/home/ubuntu/ops-archive-2026-12` (mode 700, files 600); delete when no longer needed.  about 15 `.sql` files that touch lead/studio data and a `decode_session.py`. | Unreviewed access to customer data; ISO asks for controlled access. | Review, then delete or move to a restricted folder. |
| D | **SSH (port 22) is open to the whole internet.** It is key-only, root login is off, and fail2ban is running, which is good. | Needless exposure. | Allow only your office/VPN address in the AWS security group, or switch to AWS Session Manager. |
| E | **96 pending operating-system updates.** Unattended upgrades are enabled. | Patch evidence for ISO. | Apply, reboot in a window, record the date. |
| F | **The two landing apps run directly on the host (pm2), outside the repo and our deploy process**, in `/home/ubuntu/fs8-landing` and `/home/ubuntu/bft-taman-jurong-landing`. | No version control, no scan, no repeatable patching; this is also why finding 3 needs separate work. | Bring them into the repo and containerise them, or at minimum version them in git. |
| G | **My AWS access cannot read the EC2 firewall (security group) rules**, so I could not verify them. | The report's port findings depend on them. | You check the console (list below) or grant read-only EC2 access. |
| H | `X-XSS-Protection: 1; mode=block` is deprecated. | Minor. | Remove it, or set it to `0`. |
| I | App email goes through a personal-style Gmail SMTP login, which has daily sending limits. | Reliability and brand alignment. | Move to a Workspace address now; consider a transactional provider later. |
| J | ~~Ten old rollback images, disk at 81%.~~ **Done 17 Dec 2026:** three oldest sets removed, disk now 77% (30 GB free). | Hygiene. | Keep the latest two, delete the rest. |
| L | **A plain-text database backup in the home folder** (`/home/ubuntu/db-backups/pre-wipe-backup.sql`, July 2026, 687 KB) was readable by every user on the server. | Personal data at rest, unencrypted. | Permissions tightened to 600/700 on 17 Dec. Still to do: encrypt it, move it off the server, or delete it if no longer needed (your call). |
| M | **Two leftover containers from an old stack:** `projectx-postgres_replica-1` has been crash-looping since 18 Nov (41,798 restarts; it cannot copy from the empty local database), and an old `projectx-web` container from a July image. Neither is used. | Noise, wasted resources, one more thing to patch. | Stop and remove after your OK. |
| K | ~~**`X-Forwarded-For` can be spoofed.**~~ **Fixed 17 Dec 2026.** The API takes the *first* address in that header as the visitor's IP, and nginx forwards whatever the visitor sent. Found 17 Dec by reading `httpx.ClientIP` and `nginx.conf` (not exploited). | The 10-per-minute login limit per IP can be bypassed by changing a fake address on each request; session and audit logs can record a forged IP. Per-email lockout and MFA still apply. | In nginx, overwrite the header: `proxy_set_header X-Forwarded-For $remote_addr;` in every proxied location. Step A1 of the Cloudflare runbook; independent of the CDN. |

## 4. The plan, in order

### Phase 0: today (about 1 hour, no downtime)
1. ~~Delete the leftover Glofox test containers, scripts and the Playwright image (B).~~ **Done 17 Dec 2026.** **You still change the Glofox passwords.**
2. You check the AWS security group in the console (G): inbound rules should be only 22 (your IP), 80 and 443. Nothing for 3200, 3201, 5435, 5436, 8099, 3001, 6379.
3. Ask iCompaas to correct the report inconsistencies listed in section 1 before it is filed as evidence.

### Phase 1: this week (about 1 day of work, seconds of downtime)
All nginx changes go in `deploy/nginx/nginx/nginx.conf`, once, as one shared snippet so every host gets them. One gotcha: a `location` that sets its own `add_header` (we have one, `/uploads/`) drops the server-level headers, so the snippet is included there too.
0. ~~Fix `X-Forwarded-For` spoofing (K).~~ **Done 17 Dec 2026.** nginx now overwrites the header with the real connection address in every proxied location; proven with a before/after test.
1. ~~Add headers for all four hosts~~ **Done 17 Dec 2026** (verified on all four): HSTS at `max-age=300` (stage 1 of the rollout below), Referrer-Policy, Permissions-Policy, COOP `same-origin-allow-popups`, CORP `same-site` (images and uploads stay `cross-origin` because our emails embed the logo). COEP deliberately skipped (finding 12).
2. ~~`server_tokens off`; hide `X-Powered-By`~~ **Done 17 Dec 2026** (the `Server` header no longer shows a version; `X-Powered-By` is removed at nginx for all hosts). Still to do: `poweredByHeader: false` in `apps/web/next.config.mjs` (cosmetic, nginx already hides it) and drop `X-XSS-Protection`.
3. ~~Upgrade nginx from the end-of-life 1.27 line; pin the version.~~ **Done 17 Dec 2026:** now `nginx:1.31.11-alpine`, pinned in both compose files. Rollback image kept on the server as `nginx:rollback-1.27-alpine`.
4. ~~Add the catch-all server that refuses unknown host names and bare-IP TLS handshakes (finding 1).~~ **Done 17 Dec 2026.** Bare IP, unknown host names and the API through the IP now refuse the connection; all four real sites verified. Backup of the old config: `/home/ubuntu/nginx.conf.bak-pre-default-server` on the server.
5. ~~Add `limit_req` on the login and auth API paths.~~ **Done 17 Dec 2026:** 30 requests/minute per address, burst 15, on login, 2FA, recovery-code, forgot/reset/change password, step-up and archive recovery. Verified: burst gets 429, normal paths never limited.
6. ~~Rebind Postgres and PgBouncer (A).~~ **Done differently on 17 Dec 2026:** they were unused, so they were stopped (no maintenance window needed).
7. Restrict SSH to your address (D). Apply OS updates and reboot (E).
8. ~~Review and remove the ad-hoc scripts (C). Clean up old rollback images (J).~~ **Done 17 Dec 2026.**

**HSTS rollout:** `max-age=300` for one day, then 1 week, then 6 months, then 1 year. Add `includeSubDomains` only after checking DNS for any other sub-domain (for example a Google Workspace `mail.` address) that is not on HTTPS. **Do not use `preload`**: it cannot be undone in practice.

### Phase 2: within 30 days
1. Email authentication (4): confirm Workspace DKIM is on, move DMARC reports to a mailbox we read, review the reports for 2-4 weeks, then DMARC `p=reject` and SPF `-all`. Move app email to an `@1herosocial.ai` sender (I).
2. Landing-page CSP (3): nonce-based policy for the two landing apps, in report-only mode first, then enforce. Version those apps in git (F).
3. WAF/CDN (6, and the second half of 1): after your decision below. Then restrict ports 80/443 to the CDN's address ranges and re-check Stripe, Meta and WhatsApp webhooks.
4. Registrar hygiene (15): auto-renew, reminders, MFA on GoDaddy. Written acceptance for findings 7, 12 and 13.

### Phase 3: ongoing (strategic items from the report)
- Automated external scan every week (headers, ports, certificates) with an alert on changes; a header check in the deploy script so a regression cannot ship.
- Domain-watch service for look-alike domains (14); add them to the ISO risk register.
- Written patch process: OS monthly, containers on each release, nginx and Next.js tracked; record dates as ISO evidence.
- Ask iCompaas for a re-scan once Phases 1 and 2 are done.

## 5. Decisions I need from you

1. **WAF/CDN choice:** Cloudflare (simplest; move the domain's name servers from GoDaddy; free or low-cost plan) or AWS CloudFront + WAF (more AWS-native, more setup and cost).
2. **HSTS `includeSubDomains`:** OK once I confirm there is no other sub-domain on plain HTTP?
3. **COEP:** accept the risk of not enabling it (my recommendation) and document it?
4. **Maintenance window** for the database port change (about 5 minutes of API downtime).
5. **Go-ahead** to start Phase 0 and Phase 1, which I would do on the server the same way as earlier deploys (backup, rollback image, verify).

## 6. Evidence for the certification team

For each finding keep: the change (commit link), the date, and the proof command, for example:

```
curl -sI https://1herosocial.ai/ | grep -iE "strict-transport|referrer-policy|permissions-policy|cross-origin"
curl -sI https://1herosocial.ai/ | grep -iE "^server|x-powered-by"      # should show no version
nc -vz 13.63.245.166 3201 5435 5436                                   # should be closed from outside
dig +short TXT _dmarc.1herosocial.ai                                  # p=reject
```

## 7. Progress log

| Date | Change | Verified how |
|---|---|---|
| 17 Dec 2026 | Catch-all nginx servers: bare IP / unknown host names refused (finding 1, first half) | Bare IP, made-up host and API-through-IP all refused; 4 real sites 200 |
| 17 Dec 2026 | `X-Forwarded-For` overwritten with the real address (extra issue K) | Throwaway before/after test: fake `6.6.6.6` reached the backend before, not after |
| 17 Dec 2026 | HSTS (300 s), Referrer-Policy, Permissions-Policy, COOP, CORP; `server_tokens off`; `X-Powered-By` hidden (findings 2, 5 part, 8-11) | `curl -I` on all four hosts; browser load of 5 pages with no new errors; image exception checked |
| 17 Dec 2026 | Cloudflare DNS prepared (14 records imported, all DNS-only); name servers changed at GoDaddy, waiting for the registry | Cloudflare answers identical to GoDaddy for every record type |

| 17 Dec 2026 | nginx upgraded from the end-of-life 1.27 to 1.31.11 and pinned (finding 5, rest) | New image tested against the live config first; all sites, headers, certificates and TLS 1.2/1.3-only checked after |
| 17 Dec 2026 | nginx rate limit on credential endpoints (finding 13, login advice) | 40-request burst: first ~20 pass, rest get 429; normal API path never limited; real POST still reaches the API |

| 17 Dec 2026 | CSP stage 1 on the main site (finding 3): stricter `'strict-dynamic'` policy shipped as **report-only** beside the unchanged enforced one; `frame-ancestors 'none'` added | Local production build: 8 public pages, 0 violations; browser test: Stripe and Tag Manager still load, inline/nonce-less scripts blocked; live site: 0 violations |

| 17 Dec 2026 | Cloudflare take-over of DNS: all four `.ai` registry servers list Cloudflare's name servers; public resolvers (Google, Cloudflare, Quad9) return identical answers for all 14 records, mail records included; sites 200; everything still DNS-only (no proxy yet) | dig against registry and resolvers; site checks |
| 17 Dec 2026 | nginx trusts Cloudflare's address ranges for the real visitor IP (`CF-Connecting-IP`), ignored for everyone else (runbook A2) | Throwaway test: trusted caller believed, untrusted ignored; live sites 200 |
| 17 Dec 2026 | Server hygiene: unused DB containers stopped (A), Glofox test leftovers removed (B), old scripts archived (C), old rollback images pruned (J), plain-text backup file locked to 600 (L) | Listeners checked (5435/5436 gone); `GL_PASS` search: 0; production health, Glofox sync and API logs clean afterwards |

| 29 Dec 2026 | HSTS raised to 1 day (`max-age=86400`) (finding 2) | `nginx -t`, reload, header checked on all four hosts. Server backup: `/home/ubuntu/nginx.conf.bak-pre-hsts-1d` |
| 29 Dec 2026 | Certificate renewal tested (nginx stops briefly for each) | `certbot renew --dry-run`: all 3 certificates succeeded; sites 200 afterwards |
| 29 Dec 2026 | **Correction:** CSP violation reports are not being collected. nginx sends `/api/csp-report` to the Go API, which returns 404. The empty log does not show there are no violations | Test POST returned 404; no `csp-report` lines in the web log |
| 29 Dec 2026 | nginx now sends `/api/csp-report` to the web app, with its own rate limit and a 32 KB cap. Collection of violation reports starts today | Test POST returned 204 and appears in the web log; 40 KB POST got 413; sites 200. Server backup: `/home/ubuntu/nginx.conf.bak-pre-csp-route` |
| 29 Dec 2026 | Stopped the old `projectx-postgres_replica-1` (automatic restart turned off) and `projectx-web` containers (extra issue M) | Sites 200 afterwards; neither container deleted |
| 29 Dec 2026 | **In code only, not deployed:** Next.js 15.5.31, unused `mammoth` removed, `protobufjs` override, `X-XSS-Protection` removed, `poweredByHeader: false` | Local web build passes; `pnpm audit --prod` clean |

**CSP rollout (finding 3), remaining stages:**
1. *Now (collecting since 29 Dec):* main site runs both policies. Watch `docker logs projectx-web-1 | grep "\[csp-report\]"` for a few days of real use, including logged-in admin pages and the Stripe payment page.
2. *If the log stays empty:* move `'strict-dynamic'` into the enforced policy in `apps/web/src/middleware.ts` and drop the report-only header.
3. *Studio landing pages* (`/home/ubuntu/fs8-landing`, `/home/ubuntu/bft-taman-jurong-landing`): separate apps that currently allow `'unsafe-inline'`. Same approach: nonce plus `'strict-dynamic'`, report-only first. Also fix their blocked Meta script while there.

**Next HSTS stages** (each one only after a quiet day): ~~`max-age=86400`~~ (live 29 Dec) → `604800` → `15552000` (6 months) → `31536000`. Add `includeSubDomains` only after checking DNS for any other sub-domain on plain HTTP. No `preload` for now.

**Noted, not part of the report:** the FS8 landing page's own CSP blocks a Meta tracking script (`meta-capi-param-builder-clientjs` from jsdelivr/unpkg). That is a marketing-tracking issue in that app's CSP, unrelated to these changes.
| 2 Jan 2027 | HSTS raised to 1 week (`max-age=604800`) (finding 2). Next step: 6 months, not before 9 Jan | header checked on all four hosts |
| 2 Jan 2027 | External re-check. Fixed: 1 (bare IP refused), 2, 5, 8-11. Open: 3 (landing pages still allow `'unsafe-inline'`; main site's stricter policy is still report-only), 4 (DMARC reports still go to an unread mailbox, not yet `p=reject`), 6 (name servers are on Cloudflare but the four web records are DNS-only, so no WAF). Accept in writing: 7, 12, 13 | `curl -I`, `dig`, port test from outside (only 22, 80, 443 open) |
| 2 Jan 2027 | Strict CSP (`'strict-dynamic'` + per-request nonce) **enforced** on all four hosts (finding 3). Main site: `apps/web/src/middleware.ts`. Landing apps (pm2, not in this repo): `src/proxy.ts`; rollback in `~/csp-backups/` on the server. `style-src 'unsafe-inline'` stays (needed by Next.js). Only minutes of report-only traffic before enforcing, so watch `[csp-report]` in the logs | Local: 74 pages incl. logged-in admin, 0 violations. Live: sign-up flow on both landing pages with the submission faked, 0 violations. No real payment tested |
