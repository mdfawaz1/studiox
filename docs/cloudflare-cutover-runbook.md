# Cloudflare cut-over runbook (hide the origin server)

**Goal:** visitors reach the site through Cloudflare; the server (`13.63.245.166`) accepts ports 80/443 **only from Cloudflare**. Closes finding PASSIVE-001 (origin reachable) and PASSIVE-006 (no WAF) in the security assessment.
**Chosen route:** Cloudflare, Free plan to start. **You do:** the Cloudflare, GoDaddy and AWS-console steps. **I do:** the server/nginx steps, and every check.
**Safety design:** every step can be undone in under a minute, and the firewall is locked **last**, after days of normal traffic.

Current state (checked 17 Dec 2026): name servers `ns17/ns18.domaincontrol.com` (GoDaddy); `A` records for `1herosocial.ai`, `bfttamanjurong.`, `fs8tanjongpagar.` → `13.63.245.166`; `www` is a CNAME to the apex; no `AAAA`; mail is Google Workspace (`MX aspmx.l.google.com` etc.); TXT records for SPF, DMARC, `google._domainkey` and a Google site verification.

---

## Part A: server work before anything changes at Cloudflare (I do this; needs your OK)

**A1. Stop `X-Forwarded-For` spoofing (do this first; helps today).**
In every proxied location of `deploy/nginx/nginx/nginx.conf`, change
`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` → `proxy_set_header X-Forwarded-For $remote_addr;`
Same procedure as the default-server change: syntax test, backup, in-place write, reload, verify. Check afterwards that a request sent with a fake header is recorded with the real address.

**A2. Trust Cloudflare's address for the real visitor IP (needed before turning the proxy on).**
Once Cloudflare is in front, nginx sees Cloudflare's addresses, so *every* visitor would look like a handful of IPs and share one login rate limit. Fix: in nginx, `set_real_ip_from <each Cloudflare range>;` and `real_ip_header CF-Connecting-IP;`. Only Cloudflare's ranges are trusted, so nobody else can fake it. Ranges come from https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6 (fetched at the time, with a small script to refresh them). Safe to add before the cut-over.

**A3. Move certificate renewal off port 80.**
Today certbot renews with `standalone` (it stops nginx and listens on port 80). Behind Cloudflare, with "Always Use HTTPS" on, that challenge would be redirected to a port nobody is listening on, and renewal would fail in about 2 months. Switch to the **DNS-01** method using a Cloudflare API token (`certbot-dns-cloudflare`), restricted to this one zone. Then port 80 can be closed to everyone but Cloudflare, and renewals no longer stop nginx. Check with `certbot renew --dry-run`.

---

## Part B: Cloudflare and GoDaddy (you)

**B1. Add the site.** Sign up at cloudflare.com, "Add a site", enter `1herosocial.ai`, choose **Free**. Cloudflare imports the DNS records. **Compare them one by one with GoDaddy's DNS page** (every A, CNAME, MX, TXT). Anything missing must be added, or mail or a service will break. Do not rely on the import alone.

**B2. Keep everything on grey cloud first ("DNS only").** For every record, make sure the cloud icon is **grey**. MX and TXT records must stay grey always. This makes Cloudflare behave exactly like GoDaddy's DNS at first: nothing changes for visitors.

**B3. Switch the name servers.** In GoDaddy: Domain → DNS → Nameservers → "Change" → enter the two Cloudflare name servers shown. Wait until Cloudflare says **Active** (minutes to a few hours). Then tell me; I'll check every site and email DNS from outside.

**B4. SSL settings (SSL/TLS tab).**
- Encryption mode: **Full (strict)**. Our origin has valid Let's Encrypt certificates, so this is safe. Never use "Flexible".
- Minimum TLS: 1.2.
- Turn on "Always Use HTTPS" **only after A3 is done and checked**.

**B5. Turn the proxy on one name at a time** (click the grey cloud so it turns **orange**), checking the site after each one:
1. `fs8tanjongpagar` (lowest traffic)
2. `bfttamanjurong`
3. `www`
4. `1herosocial.ai` (the main one, last)
**To undo any of them: click the cloud back to grey. It takes effect within a minute.**

**B6. Protection settings (Security tab).**
- Managed WAF rules: on.
- **Do not turn on "Bot Fight Mode" or "Under Attack" mode without exceptions.** They can challenge Stripe and Meta/WhatsApp when they call our webhooks. Add a custom rule: *URI path starts with `/webhook/`* → **Skip** the bot/WAF checks. Do the same for Stripe's webhook path if it is different.
- Rate limiting rule (the Free plan allows one): `/api/v1/auth` and the login paths, for example 20 requests per minute per IP. Our own login limit (10 per minute) and per-email lockout stay on as well.

**B7. Test the things that must not break** (I'll help you):
- Send a Stripe test webhook and check it arrives.
- Send a WhatsApp/Instagram test message and check it appears in the inbox.
- Log in, open the live inbox (it streams for a long time; our server sends a keep-alive every 20 s, well inside Cloudflare's 100 s limit), upload a file (limit 50 MB; Free plan allows 100 MB).
- Download a studio PDF report. If a report ever takes longer than 100 seconds, Cloudflare returns an error 524.

---

## Part C: lock the origin (only after at least 2 quiet days with everything on orange)

**C1. AWS console → EC2 → Security Groups → your server's group → Inbound rules.**
1. Create a *Managed prefix list* named `cloudflare-ips` with Cloudflare's IPv4 and IPv6 ranges (one place to update later).
2. Replace the rules "HTTP 80 from 0.0.0.0/0" and "HTTPS 443 from 0.0.0.0/0" (and the `::/0` ones) with the same ports from the prefix list `cloudflare-ips`.
3. Keep **22 (SSH) from your own IP only**. Make sure nothing else is open (3200, 3201, 3001, 5435, 5436, 8099).

**C2. Verify from outside (I run these).**
```
curl -m 8 -sk https://13.63.245.166/        # must time out (no answer at all)
curl -sI https://1herosocial.ai/ | grep -i cf-ray   # present: traffic goes through Cloudflare
nc -vz -w 5 13.63.245.166 80 443            # must be filtered
```
**Optional extra:** because the old server address appears in public DNS history, you can later give the server a new Elastic IP so the old address is useless.

---

## Rollback at any stage
- Orange cloud problem on one name → click it back to grey (under a minute).
- Whole thing → in GoDaddy, change the name servers back to `ns17.domaincontrol.com` / `ns18.domaincontrol.com` (propagation can take hours, so use the grey cloud first when you can).
- Firewall too strict → in AWS put the `0.0.0.0/0` rules for 80/443 back.

## Things that stay the same
Email (Google Workspace) is untouched as long as MX/TXT stay grey. The app, API and database are not changed. Stripe and Meta keep calling the same web addresses.
