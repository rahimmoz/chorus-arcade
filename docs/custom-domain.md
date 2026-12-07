# Custom domain switch (prepared, not active)

The site is staying on **GitHub Pages for now**:

- Live: <https://rahimmoz.github.io/chorus-arcade/>
- Repo: <https://github.com/rahimmoz/chorus-arcade>

There is **no active `public/CNAME`**. Adding one would make the next Pages deployment try to serve the custom
domain, so the domain switch is deliberately parked until you are ready.

The repo is now **`chorus-arcade`**. The prepared future target is **<https://chorusarcade.me/>**. Namecheap's GitHub Student Pack offer includes one year of a `.me` domain plus an SSL certificate;
renewal is paid, so check the renewal price in the cart. Any custom domain can use this same procedure.

## What is already prepared

- `site.config.json` — the switch's current state: `origin` and `repoUrl`. The script reads and updates it, so
  repeated domain or repo switches can start from the real current URLs rather than a hardcoded starting point.
- `scripts/set-custom-domain.mjs` — one command updates the canonical/Open Graph/Twitter URLs, JSON-LD, sitemap,
  robots file, README, GitHub links, and the URL printed on the generated OG card. It writes `public/CNAME` only
  when the target is a custom domain and `--apply` is used.
- `scripts/domainswitchtest.mjs` — temp-directory tests for the domain-first and repo-first paths, a second domain
  switch, and the no-op case. It is part of `npm test`.
- The launch kit points at the current GitHub Pages URL. The future domain is noted, not linked as live.

## Before you switch

1. **Register the domain** and complete any verification. For the Namecheap student `.me`, use the GitHub Student
   Pack offer, search `chorusarcade.me`, apply the offer, and confirm the first year is free at checkout.
2. **Add the DNS records** at the registrar (Namecheap → Domain List → Manage → Advanced DNS). Remove parking or
   URL-redirect records first. Use **DNS only**, not a proxy:

   | Type | Host | Value |
   | --- | --- | --- |
   | A | `@` | `185.199.108.153` |
   | A | `@` | `185.199.109.153` |
   | A | `@` | `185.199.110.153` |
   | A | `@` | `185.199.111.153` |
   | AAAA | `@` | `2606:50c0:8000::153` |
   | AAAA | `@` | `2606:50c0:8001::153` |
   | AAAA | `@` | `2606:50c0:8002::153` |
   | AAAA | `@` | `2606:50c0:8003::153` |
   | CNAME | `www` | `rahimmoz.github.io.` |

   Keep the trailing dot on the CNAME if the form accepts it; otherwise enter `rahimmoz.github.io`.

3. **Wait for DNS** to resolve (`nslookup chorusarcade.me` or <https://dnschecker.org/>) before the cutover.

## Cut over

From the repository root:

```bash
# 1. See exactly what would change; no files are written.
npm run domain:switch -- --domain chorusarcade.me --dry-run

# 2. Apply the URL rewrite, update site.config.json, and write public/CNAME.
npm run domain:switch -- --domain chorusarcade.me --apply

# 3. Regenerate the share card so its printed URL is the new one.
npm run ogimage

# 4. Verify the build and the Pages-style sub-path smoke test.
npm run build
npm run smoketest
```

Review `git diff` before committing. Then commit, push, and let the Pages workflow deploy. In **GitHub → Settings
→ Pages**, set the custom domain to `chorusarcade.me` if it is not already filled from `CNAME`, wait for the DNS
check, and enable **Enforce HTTPS**. GitHub Pages supplies the certificate; the Namecheap SSL offer is optional.

Finally, re-submit the sitemap in Google Search Console/Bing Webmaster Tools for the new URL and update any
external links.

## Repeat switches

The script can run again because `site.config.json` records the URL it just wrote. Do not edit that file by hand
unless you are deliberately repairing drift.

The current repo is already `chorus-arcade`, so the repo-first sequence is how this state was reached. The script still
supports both orders for future changes:

**Domain first, then a new repo name** — the custom domain stays active and only GitHub links change:

```bash
npm run domain:switch -- --domain chorusarcade.me --apply
npm run domain:switch -- --repo new-repo --apply
```

**A new repo name first, then the domain** — the Pages origin moves to the new repo, then the domain replaces it:

```bash
npm run domain:switch -- --repo new-repo --apply
npm run domain:switch -- --domain chorusarcade.me --apply
```

Changing the domain again updates `public/CNAME` and the source URLs; a second run to the same target is a no-op:

```bash
npm run domain:switch -- --domain chorusarcade.com --apply
```

The script refuses when `public/CNAME` and `site.config.json` disagree. Resolve the drift, or use `--force` only
when you have checked which state is correct. A repo rename without a custom domain changes the Pages path, as happened from `/marblecut/` to
`/chorus-arcade/`; the script updates canonical links, but external links still need updating.

## Revert

The switch is ordinary committed source changes. To go back:

1. Remove `public/CNAME`.
2. Revert the URL-rewrite commit (or run `git revert`).
3. Set `site.config.json` back to the restored origin and repo URL.
4. Rebuild and deploy.
5. Remove the custom domain in GitHub → Settings → Pages if you no longer want it.

The domain and its DNS records can stay in place; they simply point at GitHub Pages without being the configured
custom domain.

## Test the switch without applying it

```bash
npm run domain:switch:test
```

The test copies a tiny site into a temp directory, runs the real script there, and covers both sequence orders plus
repeat/no-op behavior. It does not touch this repo or write a real `public/CNAME`.

## Current vs future

| | Current | Prepared future |
| --- | --- | --- |
| Site origin | `https://rahimmoz.github.io/chorus-arcade/` | `https://chorusarcade.me/` |
| Custom domain | Not configured | `chorusarcade.me` |
| `public/CNAME` | Absent | Written only by `--apply` |
| Repo | `rahimmoz/chorus-arcade` | optionally another repo name |
| State file | `site.config.json` | Updated by the script |
| Launch kit | Uses the current URL | Notes the domain as a future option |
