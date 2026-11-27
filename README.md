# ShortsFlow ⚡

> **Fast AI Video Clipping, Repurposing & YouTube Scheduling Platform**
> Converts long-form videos or YouTube links into viral, captioned 9:16 vertical shorts for TikTok, Instagram Reels, and YouTube Shorts.

---

## 🌟 Key Features

### 1. Dual Ingestion & High-Speed Audio Hashing
- **Flexible Ingestion:** Drag-and-drop local video files (`.mp4`, `.mov`, `.webm`), local filesystem paths, or YouTube URLs with content rights validation.
- **Audio Extraction & Caching:** High-speed 16kHz mono WAV extraction using `ffmpeg` with streaming SHA-256 fingerprinting.
- **Transcript Cache:** Instant cache hits on identical audio files to skip Whisper transcription entirely.

### 2. Fast Cloud & Local Whisper Transcription
- **Groq Whisper Turbo (`whisper-large-v3-turbo`):** Word-level timestamps in seconds.
- **Local Fallback:** Automatic offline fallback to `faster-whisper` (`int8`, `beam_size=1`).

### 3. Multi-Signal AI Viral Moment Finder
- **Parallel Claude Analysis:** Concurrent analysis of transcript windows to select peak viral moments.
- **Natural Boundary Snapping:** Snaps start and end timestamps strictly to sentence pauses so words and syllables are never cut mid-sentence.
- **Multi-Signal Audio & Heatmap Boost:** Combines transcript insights with RMS audio excitement spikes (laughter, cheering, vocal volume emphasis) and YouTube public retention heatmap peaks.
- **Deduplication:** Automatic removal of overlapping candidate moments.

### 4. Natural-Language Moment Search
- **Transcript Semantic AI:** Search video transcripts using conversational prompts (e.g., *"Find where they discuss pricing"*, *"Clip the funniest reaction"*).
- **On-Demand 9:16 Generation:** 1-click on-demand clip generation with automatic reframing and captions.

### 5. 4-Mode 9:16 Smart Vision Reframer
- **Single Speaker:** Kalman / moving-average horizontal center smoothing based on downscaled 320px face tracking.
- **2-Speaker Podcast Split:** Active speakers stacked 50% top and 50% bottom in 9:16.
- **Gaming & Sports Modes:** Intelligent overlay and action tracking.
- **Center Crop Fallback:** Safe default when faces are not detected.

### 6. Animated Captions Engine
- **5 Word-by-Word ASS Presets:** Hormozi, MrBeast, Karaoke Bounce, Minimal Box, and Clean Subtitles.
- **Visual Hooks:** 3-second persistent top hook banner and dynamic color highlights.

### 7. Interactive Timeline Studio Inspector
- **Interactive 9:16 Player:** Real-time playback with face-tracking bounding HUD box, safe-zone guidelines, and active subtitle pop.
- **Multi-Track Timeline:** Scrubbable 60fps playhead, Trim Start / Trim End drag handles, Spoken Word tokens, B-Roll cutaways, and SFX markers.
- **Interactive Transcript Editor:** Click any word to seek the video; edit words and assign SFX triggers.
- **Web Audio SFX Synthesizer:** Browser-generated sound effects (whoosh, pop, tick, boom).

### 8. Brand Kit Studio
- Standardize brand typography, casing, and accent colors (Emerald, Neon Yellow, Violet, Cyan, Hot Pink).
- Custom watermark logo overlay, opacity, and positioning with 1-click sync across all clips.

### 9. YouTube Shorts Publishing & Scheduler
- **Google OAuth2 Connection:** YouTube Data API v3 upload integration.
- **7-Day Social Calendar Grid:** Visual scheduling calendar with daily posting limit management.
- **Publish Now vs. Schedule:** Immediate release or scheduled release.

### 10. Channel Autopilot
- **Folder Watcher:** Scans local directory for new videos and automatically triggers clipping.
- **"Review First" Toggle:** Automatic queueing with optional manual approval safety gate.

---

## 🏗️ Architecture & Tech Stack

```text
d:\HookPulse\
├── shortsflow/
│   ├── backend/               # FastAPI + SQLite + FFmpeg + Groq/Whisper + Anthropic
│   │   ├── app/
│   │   │   ├── main.py        # REST API + SSE progress stream
│   │   │   ├── models.py      # SQLAlchemy models
│   │   │   ├── pipeline/      # Audio, transcribe, moments, crop, captions, render
│   │   │   ├── services/      # Search, audio signals, autopilot, youtube
│   │   │   └── workers/       # Celery worker & beat
│   │   └── tests/             # Pytest test suite (16 tests)
│   ├── frontend/              # React 19 + Vite + Tailwind CSS v4
│   │   ├── src/
│   │   │   ├── App.tsx        # Main navigation & studio state
│   │   │   ├── components/    # Create, Results, Inspector, Library, BrandKit, Calendar, Autopilot
│   │   │   └── types/         # TypeScript definitions
│   └── docker-compose.yml
├── docker-compose.yml         # Root compose orchestrator
└── README.md
```

---

## 🚀 Quick Start (Local Development)

### 1. Backend Setup

```bash
cd shortsflow/backend
python -m venv .venv
# Windows:
.venv\Scripts\activate
# Linux/macOS:
source .venv/bin/activate

pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8010 --reload
```

Backend runs on **http://127.0.0.1:8010** (Swagger API Docs: `http://127.0.0.1:8010/docs`).

### 2. Frontend Setup

```bash
cd shortsflow/frontend
npm install
npm run dev
```

Frontend runs on **http://localhost:3010**.

### 3. Run Tests

```bash
cd shortsflow/backend
pytest -v
```

All 16 unit tests run in ~2 seconds.

---

## 🐳 Docker Run

```bash
docker-compose up --build
```
