# ShortsFlow — Fast Personal YouTube Shorts Automation

Turn long-form videos into ready-to-publish 9:16 YouTube Shorts in minutes, review/edit AI metadata & caption styles, and schedule or auto-queue to YouTube.

## Speed Architecture
- **Audio & Hash Cache:** Extracts 16kHz mono PCM WAV with `ffmpeg` and computes streaming SHA-256 hashes so re-runs skip transcription.
- **Transcription:** Uses **Groq `whisper-large-v3-turbo`** by default (`TRANSCRIBE_BACKEND=groq`), with local `faster-whisper` (`int8`, `beam_size=1`) fallback (`TRANSCRIBE_BACKEND=local`).
- **Parallel Moment Selection:** Splits transcripts into overlapping windows and invokes Claude in parallel, snapping boundaries strictly to sentence/word pauses.
- **320px / 2s Face Crop:** Samples frames downscaled to 320px every 2 seconds, detects faces, and smooths the 9:16 crop path.
- **Parallel Rendering & Progressive SSE:** Renders clips in parallel (`-preset veryfast -crf 23`, auto-detecting `h264_nvenc` or `h264_videotoolbox`) and streams each finished clip immediately via Server-Sent Events (`clip_ready`).

## Quick Start (Docker Compose)
1. Copy `.env.example` to `.env` and add your keys:
   - `ANTHROPIC_API_KEY`
   - `GROQ_API_KEY`
   - `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` (for YouTube Data API v3 OAuth)
2. Start all services:
   ```bash
   docker compose up --build
   ```
3. Open **http://localhost:3010** (API docs at **http://localhost:8010/docs**).

## Login
ShortsFlow asks for a password before it shows anything.

- **First time:** open http://localhost:8010 **on the PC that runs ShortsFlow** and create the password. For
  safety it cannot be created from a phone or another device.
- **Docker or a server:** set `APP_PASSWORD` (and `SESSION_SECRET`, any long random text) in `.env`, because
  there the browser never counts as "on this PC".
- **Change it:** account button (top right) → Change password. Every other device is signed out.
- **Forgot it:** stop ShortsFlow, then in `shortsflow/backend` run `.venv\Scripts\python.exe -m app.reset_password`
  and create a new one at http://localhost:8010. Videos and settings are kept.
- 5 wrong passwords lock that device out for 10 minutes.

## Deploy on Render (website + backend in one service)
`render.yaml` (repository root) and `shortsflow/Dockerfile` run the website and the backend as **one** web
service. Two separate services would break the login: browsers treat two `onrender.com` addresses as
different sites and do not share the login cookie.

1. Render dashboard: **New > Blueprint**, pick this GitHub repository, then **Apply**.
2. When asked, fill in `APP_PASSWORD` (your login password, 8+ characters). `SESSION_SECRET` is generated.
   Add `GROQ_API_KEY` (free, console.groq.com) and optional `ANTHROPIC_API_KEY` in the Render **Environment** tab when ready for API integration.
3. Wait for the first build (several minutes), then open the `https://...onrender.com` address and log in.

Notes:
- The Blueprint defaults to `plan: free` (no card required, ephemeral storage in `/tmp/shortsflow-storage`). Note that the free plan has 512 MB of memory (large HD renders can hit memory limits) and no disk, so restarts clear uploaded videos and the database. For production video rendering, upgrade to `1c-2g` with a `/var/data` disk.
- Every push to `main` redeploys automatically.
- Caption fonts on the server are DejaVu; Windows fonts such as Impact or Arial Black fall back to it.
- YouTube often blocks downloads from cloud servers, so "Owned URL Import" may fail there; upload the file.
- YouTube connect needs `GOOGLE_REDIRECT_URI=https://<your-app>.onrender.com/api/youtube/oauth/callback`
  (set it in Render and in Google Cloud).

## Run on your own Windows PC (no Docker)
After the first-time setup in the root README, double-click **`start-shortsflow.cmd`**. It builds the website and
runs everything on **http://localhost:8010**. Keep its window open; closing it stops ShortsFlow.

## Use it from your phone (private, with Tailscale)
ShortsFlow has **no login of its own**, so never put it on the public internet. Tailscale makes it reachable only
from devices signed in to your Tailscale network.

1. Install [Tailscale](https://tailscale.com/download) on the PC and the phone, and sign in to the **same account** on both.
2. Start ShortsFlow with `start-shortsflow.cmd`.
3. Once only, in PowerShell on the PC:
   ```powershell
   & "$env:ProgramFiles\Tailscale	ailscale.exe" serve --bg 8010
   ```
   If it prints a link, open it, turn on HTTPS for your network, and run the command again. HTTPS publishes the
   PC's name and your network's `.ts.net` name in public certificate logs, so rename the PC in Tailscale first if
   its name is personal. The app itself stays private.
4. Open the `https://<pc-name>.<network>.ts.net` address it prints on your phone, with Tailscale connected.

- `tailscale serve` is private. **Do not use `tailscale funnel`**: it makes the app public, with no login.
- Everyone on your Tailscale network can use the app, so do not invite people or share this PC unless you want that.
- The PC must be on, awake, online, and running ShortsFlow.
- Connect YouTube on the PC at http://localhost:8010, because Google's redirect address is `localhost`.
- To stop sharing: `& "$env:ProgramFiles\Tailscale	ailscale.exe" serve reset` (this clears all `serve` settings on the PC).

## YouTube Data API v3 OAuth Setup
1. In Google Cloud Console, enable **YouTube Data API v3**.
2. Create an OAuth 2.0 Web Client ID with redirect URI:
   `http://localhost:8010/api/youtube/oauth/callback`
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`.
4. Click **Connect YouTube OAuth** in the **YouTube Schedule** tab.

## Autopilot Watched Folder
Enable **Autopilot Mode** in the **Autopilot** tab and drop `.mp4`, `.mov`, or `.webm` files into `WATCH_DIR` (`./storage/watch`).
- With **Review First** ON, clips pause in `READY` status for your approval.
- With **Review First** OFF, clips are automatically approved and queued into schedule slots respecting your **Daily Posting Limit**.
