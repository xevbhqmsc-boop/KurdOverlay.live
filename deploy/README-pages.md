# KurdOverlay: Cloudflare Pages via Wrangler

This deployment keeps the existing Python and Node.js services on Windows.
Pages serves the static site; the `_worker.js` bridge forwards API, WebSocket,
downloads, SPA fallback, and unstaged/oversized asset requests to the local
gateway on port 8080. A generated asset-path manifest prevents Pages' SPA
fallback from returning `index.html` in place of large media. It does not
replace either server.

## What is already running

| Port | Service | Purpose |
| --- | --- | --- |
| 3000 | `server.py` (Python) | Static fallback, HTML runtime configuration, and proxying API requests to Node |
| 8091 | `tiktok-service/server.js` (Node.js 24+) | REST API, state, TikTok integration, and WebSocket endpoint |
| 8080 | `deploy/gateway.py` (Python) | Sends `/ws` to 8091 and all other requests to 3000; Cloudflare Tunnel targets this port |

`KurdOverlayWatchdog` and `KurdOverlayTunnel` are already registered for the
current Windows user and were running when checked. They start the local
servers and Quick Tunnel at logon. No task or source file is overwritten by
the Pages preparation script. Boot-level tasks are not visible to a
non-elevated account; verify them as Administrator before adding any tasks.

The static output directory is `tikoverlay.live`. The repository root is not
a build directory, and the root `package.json` has no build script. Do not
deploy the repository root or `cloudflare-prototype`.

## Prepare and test locally (does not publish)

Run PowerShell from the repository root:

```powershell
$pagesOutput = & ".\deploy\prepare-pages.ps1"
$pagesOutput
```

The script stages only the site files, using same-drive hard links so it does
not duplicate the media or modify the originals. It omits `node_modules`,
debug/backup files, extracted development fragments, captured
`cdn-cgi/challenge-platform` files, and assets larger than Pages' 25 MiB
per-file limit. The Pages Worker removes stale HTML references to challenge
scripts, and the staging script removes captured inline challenge snippets
from staged copies only. The email-decoder script still used by site HTML is
retained.
Requests for omitted oversized assets go through the existing backend.
It stops if the staged Wrangler file count exceeds 20,000 or the output
directory already exists.

For a local Pages/Worker smoke test, keep the existing services running and
start Wrangler in one PowerShell window:

```powershell
npx --yes wrangler@latest pages dev "$pagesOutput" --binding "BACKEND_ORIGIN=http://127.0.0.1:8080" --port 8788
```

In another PowerShell window, check the page, the rewritten config, and the
Node API:

```powershell
(Invoke-WebRequest "http://127.0.0.1:8788/" -UseBasicParsing).StatusCode
Invoke-RestMethod "http://127.0.0.1:8788/config"
Invoke-RestMethod "http://127.0.0.1:8788/api/status"
```

Check a real SVG, font, stylesheet, and JavaScript asset as well:

```powershell
(Invoke-WebRequest "http://127.0.0.1:8788/widgets/goals/top-3-royal-butterfly-tappers/iraq-flag.svg" -UseBasicParsing).StatusCode
(Invoke-WebRequest "http://127.0.0.1:8788/assets/fonts/Foda-Free-Font.ttf" -UseBasicParsing).StatusCode
(Invoke-WebRequest "http://127.0.0.1:8788/assets/css/alert-library.css" -UseBasicParsing).StatusCode
(Invoke-WebRequest "http://127.0.0.1:8788/assets/vendor/supabase/supabase.min.js" -UseBasicParsing).StatusCode
```

Open `http://127.0.0.1:8788/` and test the dashboard, an overlay, image/font
loading, an API-backed setting, and a live WebSocket connection. Stop the
local Wrangler process with Ctrl+C when finished.

## First Cloudflare Pages deployment (only after the local test)

These commands use Wrangler direct upload, not the dashboard uploader and not
GitHub. A free Cloudflare account is required; no paid plan or payment card is
needed for this Pages workflow.

```powershell
npx --yes wrangler@latest login
npx --yes wrangler@latest pages project create kurdoverlay --production-branch main
```

Read the current Quick Tunnel URL from `deploy\public-url.txt`:

```powershell
Get-Content ".\deploy\public-url.txt"
```

Set the Pages runtime binding. When Wrangler asks for the value, paste the
current `https://....trycloudflare.com` URL. This is a server-side binding,
not a key embedded in HTML or JavaScript:

```powershell
npx --yes wrangler@latest pages secret put BACKEND_ORIGIN --project-name kurdoverlay
```

Then stage and deploy directly with Wrangler:

```powershell
$pagesOutput = & ".\deploy\prepare-pages.ps1"
npx --yes wrangler@latest pages deploy "$pagesOutput" --project-name kurdoverlay --branch main
```

Wrangler supports up to 20,000 files on Pages; the dashboard drag-and-drop
limit is 1,000. Pages still rejects any individual asset over 25 MiB. The
preparation script leaves those larger files on the Windows server and routes
requests for them through the Worker rather than deleting or recompressing
them.
The first Pages upload is about 1.2 GiB. Staging uses hard links and does not
make another full copy on disk, but the upload still uses that much network
traffic.

## After deployment

Use the `*.pages.dev` URL printed by Wrangler:

```powershell
$site = "https://kurdoverlay.pages.dev"
(Invoke-WebRequest "$site/" -UseBasicParsing).StatusCode
Invoke-RestMethod "$site/config"
Invoke-RestMethod "$site/api/status"
```

Also open the URL in a browser and test SVG/images/fonts/CSS/JavaScript, a
dashboard API action, an overlay, and its WebSocket. A successful page load
alone does not prove the backend is reachable.

## Quick Tunnel limits and automatic startup

Quick Tunnels are for testing, not production: the URL is temporary, changes
when the tunnel is recreated, stops working when the process stops, has no
uptime guarantee, and supports up to 200 in-flight requests. Anyone who knows
the URL can reach the existing dashboard/backend; this project currently has
no login gate on that public dashboard. After a Quick Tunnel URL
changes, update `BACKEND_ORIGIN` with the `pages secret put` command above.
The current logon tasks start the tunnel automatically, but they do not
update the Pages binding. A named Tunnel with a hostname you control is
needed before the Pages-to-backend address can remain fixed.

The computer must be powered on, connected to the internet, and not asleep
for API, TikTok, WebSocket, downloads, or oversized media to work. Turning it
off stops those backend functions; only assets already uploaded to Pages
remain available.
