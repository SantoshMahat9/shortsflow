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
