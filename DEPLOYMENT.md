# Cloudflare Pages and R2 deployment

GitHub is the source of truth. Cloudflare Pages builds and deploys the portfolio automatically from GitHub; R2 serves published media, including 3D models, that exceed the Pages asset-size limit.

## Live configuration

```text
Production branch: main
Build command: npm ci && npm run build:cloudflare
Output directory: dist
Framework preset: none
Node version: 22.16.0
PORTFOLIO_MEDIA_ORIGIN: https://media.jervistuazon.com
Canonical site: https://www.jervistuazon.com
Apex redirect: https://jervistuazon.com -> canonical www host
R2 media domain: https://media.jervistuazon.com
```

Preview deployments are enabled for non-production branches and pull requests. The committed `.node-version` pins the Cloudflare and local Node version.

## Build behavior

`npm run build:cloudflare` performs the full production build:

1. Regenerate project landing pages, `sitemap.xml`, and `robots.txt`.
2. Run cache busting and CSS/JavaScript minification.
3. Identify supported runtime media larger than 25 MiB in the source tree when the R2 origin is configured.
4. Recreate `dist/` from scratch and copy only the production files that Pages will serve.
5. Rewrite media references in the copied files and finalize the White Model and Forestville cache versions.
6. Verify the finished deployment artifact.
7. On Cloudflare Pages, wait for the expected R2 objects to be publicly readable before allowing deployment. Local builds skip this network gate; use `npm run media:verify` to run it explicitly.

The cache version ignores differences between Windows and Linux line endings. The build uses the same Forestville landscape fix for the source export and the published page. A fresh export gets the fix during the build, with no follow-up commit to `main`. The [manual repair workflow](.github/workflows/apply-forestville-mobile-fix.yml) is only for explicitly updating the checked-in export on `main`. Do not edit or publish `dist/` manually.

## Optional Pages settings

These dashboard settings are independent of the repository. Confirm the current settings and inspect a Preview build log before changing production.

- If the log shows two dependency installs, keep `npm ci && npm run build:cloudflare` and set [`SKIP_DEPENDENCY_INSTALL=1`](https://developers.cloudflare.com/pages/configuration/build-image/#skip-dependency-install) for that environment. Only use this setting while the build command installs dependencies itself.
- Enable [Build cache](https://developers.cloudflare.com/pages/configuration/build-caching/) to reuse npm downloads between builds.
- To skip documentation-only pushes, keep the [Build watch paths](https://developers.cloudflare.com/pages/configuration/build-watch-paths/) include rule `*` and exclude `AGENTS.md`, `DEPLOYMENT.md`, and `skills/*`. Keep `CLOUDFLARE_PAGES_PREVIEW_TRIGGER.md` available for intentional previews. Changes to site files, media, or build scripts should still trigger a build.

## Adding a web presentation

For a standard exported presentation, add a new immediate child folder such as `presentation/client_web_presentation/` containing:

- `index.html`
- optional root runtime files such as CSS or JavaScript
- optional runtime media and data under `assets/`
- bundled `vendor/` libraries and decoders referenced by shipped runtime files

The Cloudflare build discovers and publishes the folder automatically. Use a `.no-publish` file inside a draft folder to exclude it. Authoring subdirectories and an unreferenced `project.manifest.json` are not shipped. Add or edit `gallery-data.js` only when the presentation should also appear as a portfolio gallery card.

`presentation/site_feasibility/` has a scoped runtime exception: its `_next/` framework assets, `development/` viewer (including the split `.bin` model), and root `.rsc` payload are published. Its `.vite/` build metadata is excluded. Preserve folder-relative asset URLs when replacing this export and run `npm run check:update` before pushing.

## Routine portfolio update

Before editing a clean `main` checkout, run `git pull --ff-only origin main`. Use the Node version in `.node-version`. Install dependencies on first use or when the lockfile changes.

```powershell
npm.cmd ci
```

After editing, run the production-equivalent build and regression test with one command:

```powershell
npm.cmd run check:update
```

The helper sets `PORTFOLIO_MEDIA_ORIGIN=https://media.jervistuazon.com` for its child processes and runs the Pages build, Cloudflare and R2 regression tests, and feasibility tests. No separate generator or minification command is needed.

Review `git diff`, commit only the intended files, and push a branch for Preview/PR validation. Merging to `main` triggers the production Pages deployment automatically. Use a direct `main` push only when explicitly requested.

Do not run `deploy.bat`; it is the legacy GitHub Pages publisher.

## Automatic oversized-media publishing

The build and R2 uploader share a media inventory. Supported runtime assets above **25 MiB** (including GLB models, binary buffers, textures, and videos) are served from R2 instead of copied into the Pages upload. Draft presentations marked `.no-publish`, authoring files, build output, and dependencies are excluded. Existing video URLs remain compatible.

New nonvideo objects use a content hash in their filename. Replacing `model.glb` therefore produces a new R2 URL automatically, without stale immutable-cache responses. Keep using ordinary local asset references in source HTML/JavaScript; the build generates the production URLs. Models with external relative dependencies need those dependencies to remain resolvable; use a self-contained GLB when possible.

[`sync-r2-media.yml`](.github/workflows/sync-r2-media.yml) runs on relevant pushes to `main`, including changes to the upload/build automation. It checks out the triggering commit with [one commit of history](https://github.com/actions/checkout/blob/v4/README.md) and uses `--all` to check the complete current inventory against `portfolio-media-production`. It uploads missing objects with the correct content type, retains old objects, and can backfill missing media even if its source file did not change. The independent secret scan still fetches full history.

The existing Pages build command now runs a public-media readiness gate. It checks object availability, size, content type, browser access, and range support and waits a bounded time for the concurrent R2 Action. If media is missing or unusable, the build fails instead of publishing broken references. No R2 credentials are needed in Pages: they remain in the existing GitHub Action.

For normal publishing, validate with `npm run check:update` and publish through the authorized branch/merge workflow. Media and references can be included together; separate media-only and reference commits are no longer required. GitHub's own file-size restrictions still apply: this automation solves the Pages 25 MiB asset limit and does not bypass GitHub's limits.

A preview that introduces new large media requires that media to be uploaded first. With publication authority, dispatch the R2 sync workflow for that trusted branch, verify the URLs, then retry its preview build. Do not run privileged upload jobs for untrusted pull requests. Production uploads remain automatic on `main`. A preview also needs its origin allowed by the existing R2 CORS policy; the preview gate checks that origin and reports a missing permission rather than publishing a broken viewer. Production checks the canonical site origin.

Useful commands:

- `npm run media:sync:dry`: inspect the upload inventory and object keys without uploading.
- `npm run media:sync`: explicitly upload/reconcile using local AWS CLI and the R2 environment variables.
- `npm run media:verify`: verify public R2 availability without credentials (set `PORTFOLIO_MEDIA_ORIGIN=https://media.jervistuazon.com`).

The GitHub Actions workflow uses these existing repository secrets:

- `CLOUDFLARE_ACCOUNT_ID`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`

Never expose credentials in code, logs, commits, or documentation. Routine publishing does not require changes to these secrets, DNS, Pages environment variables, or R2 CORS.

## Local environment and secret scanning

Copy [`.env.example`](.env.example) to `.env.r2.local` for local credentials. All template values are empty placeholders. `.gitignore` excludes `.env` and `.env.*`, with only `.env.example` allowed in Git. Never force-add local environment files.

The local uploader uses `CLOUDFLARE_ACCOUNT_ID`, `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY`; the AWS values are the same R2 credentials stored in GitHub as `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. An environment file is not loaded automatically. For a local dry run with Node 22, use `node --env-file=.env.r2.local scripts/sync-r2-media.js --all --dry-run`. Leave `R2_MEDIA_BUCKET` empty to use the production bucket default, or set a bucket explicitly.

[The secret scan workflow](.github/workflows/secret-scan.yml) runs on pushes, pull requests, and manual dispatches. It installs a pinned, checksum-verified Gitleaks release and scans all fetched Git history with redacted output. It needs no Cloudflare/R2 credentials or Gitleaks license. [The configuration](.gitleaks.toml) retains the default provider rules and adds detection for R2's hexadecimal credentials. A finding fails the job; no historical baseline is silently ignored. The sole false-positive exception requires both an exact historical npm cache path and readable-stream's public release-signing GPG fingerprint; it does not exclude the cache directory or disable a detection rule.

To repeat the audit locally with Gitleaks 8.30.1 installed:

```powershell
gitleaks git --config=.gitleaks.toml --redact --no-banner --log-opts="--all --full-history" .
```

Scans cover fetched reachable history and detectable plaintext patterns; they cannot prove that a secret never existed in deleted remote refs, inaccessible objects, encrypted data, or binary assets. If a real credential is found, revoke or rotate it before considering a separate history cleanup.

## Production verification

After a successful `main` deployment, verify:

- The changed route on `https://www.jervistuazon.com`.
- Desktop and mobile behavior.
- Browser console and network errors.
- Gallery filtering and generated project pages when applicable.
- Presentation behavior when applicable.
- Video playback and seeking through `https://media.jervistuazon.com` when applicable.
- Apex redirects preserve paths and query strings.

Do not assume a successful Git push means the Cloudflare build or live deployment succeeded.

## Rollback

Revert the offending Git commit and publish the revert through the same validation path. For a media problem, restore the previous gallery/presentation reference; old R2 objects are intentionally retained.

Do not change nameservers, disable Cloudflare Pages, or delete R2 objects as a routine rollback. GitHub Pages and the original R2 bucket remain temporary migration rollback protection until the monitoring and retirement phase is complete.
