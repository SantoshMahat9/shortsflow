from datetime import date, datetime, timedelta, timezone
import json
import logging
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models import AutomationSettings, Clip, YouTubeToken

logger = logging.getLogger(__name__)

YOUTUBE_SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",
]


def get_or_create_settings(db: Session, settings: Settings) -> AutomationSettings:
    row = db.get(AutomationSettings, 1)
    if row is None:
        row = AutomationSettings(id=1, watch_dir=settings.WATCH_DIR)
        db.add(row)
        db.commit()
        db.refresh(row)
    elif not row.watch_dir:
        row.watch_dir = settings.WATCH_DIR
        db.commit()
        db.refresh(row)
    return row


def resolve_zone(tz_name: str | None) -> ZoneInfo:
    """ZoneInfo for a stored IANA name, falling back to UTC for empty/unknown values."""
    try:
        return ZoneInfo(tz_name or "UTC")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def count_posts_on_date(
    db: Session, target_day: date, exclude_clip_id: str | None = None, tz_name: str | None = "UTC"
) -> int:
    """Count scheduled or published Shorts on a calendar date in the creator's time zone."""
    zone = resolve_zone(tz_name)
    clips = list(db.scalars(select(Clip).where(Clip.scheduled_at.is_not(None))))
    total = 0
    for c in clips:
        if exclude_clip_id and c.id == exclude_clip_id:
            continue
        if c.publish_status in ("SCHEDULED", "PUBLISHED") and c.scheduled_at is not None:
            dt = c.scheduled_at
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            if dt.astimezone(zone).date() == target_day:
                total += 1
    return total


def find_next_available_slot(
    db: Session,
    daily_limit: int,
    preferred_hour: int = 15,
    start_from: datetime | None = None,
    tz_name: str | None = "UTC",
) -> datetime:
    """Earliest future slot respecting daily_limit; days and preferred_hour are in the creator's time zone."""
    zone = resolve_zone(tz_name)
    now = start_from or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    local_now = now.astimezone(zone)

    for day_offset in range(0, 90):
        candidate_day = (local_now + timedelta(days=day_offset)).date()
        count = count_posts_on_date(db, candidate_day, tz_name=tz_name)
        if count < max(1, daily_limit):
            slot = datetime(
                candidate_day.year, candidate_day.month, candidate_day.day, preferred_hour, 0, 0, tzinfo=zone
            ) + timedelta(minutes=count * 45)
            if slot <= now:
                slot = now + timedelta(minutes=10 + count * 15)
            return slot.astimezone(timezone.utc)

    return now + timedelta(days=90)


def build_oauth_flow(settings: Settings, code_verifier: str | None = None, state: str | None = None):
    """Build the OAuth flow. The callback must pass the same PKCE code_verifier (and state) the auth URL used."""
    if not settings.GOOGLE_CLIENT_ID or not settings.GOOGLE_CLIENT_SECRET:
        raise ValueError("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set in .env for YouTube OAuth.")
    from google_auth_oauthlib.flow import Flow

    client_config = {
        "web": {
            "client_id": settings.GOOGLE_CLIENT_ID,
            "client_secret": settings.GOOGLE_CLIENT_SECRET,
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
            "redirect_uris": [settings.GOOGLE_REDIRECT_URI],
        }
    }
    extra: dict = {}
    if code_verifier:
        extra["code_verifier"] = code_verifier
    if state:
        extra["state"] = state
    return Flow.from_client_config(
        client_config=client_config,
        scopes=YOUTUBE_SCOPES,
        redirect_uri=settings.GOOGLE_REDIRECT_URI,
        **extra,
    )


def get_youtube_connection_status(db: Session, settings: Settings) -> dict:
    token = db.get(YouTubeToken, 1)
    return {
        "oauth_configured": bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET),
        "connected": token is not None,
        "channel_title": token.channel_title if token else None,
        "updated_at": token.updated_at.isoformat() if token else None,
    }


def build_youtube_metadata(clip: Clip) -> tuple[str, str, list[str]]:
    """Title, description and tags within YouTube's limits (100 chars, 5000 chars, 500 chars of tags)."""
    from app.services.seo import clean_hashtags, clean_tags

    title = " ".join((clip.title or "ShortsFlow Clip").split())
    if "#shorts" not in title.lower() and len(title) + 8 <= 100:
        title = f"{title} #Shorts"  # only when it fits: never cut the real title to make room
    title = title[:100]
    hashtags = clean_hashtags(list(clip.hashtags or []), limit=6)
    description = f"{(clip.description or '').strip()}\n\n{' '.join(hashtags)}".strip()[:5000]
    tags = clean_tags(list(clip.tags or []) + [h.lstrip("#") for h in hashtags])
    return title, description, tags


def upload_short_to_youtube(
    db: Session,
    settings: Settings,
    clip: Clip,
    publish_at: datetime | None = None,
) -> str:
    """Upload a rendered 9:16 MP4 clip to YouTube Data API v3 via stored OAuth2 credentials."""
    token_row = db.get(YouTubeToken, 1)
    if token_row is None:
        raise ValueError("YouTube account is not connected. Click 'Connect YouTube' in Schedule first.")
    if not clip.video_path:
        raise ValueError("Clip has not been rendered yet.")

    video_file = settings.storage_root / clip.video_path
    if not video_file.exists():
        raise FileNotFoundError(f"Rendered clip missing: {video_file}")

    from google.auth.transport.requests import Request
    from google.oauth2.credentials import Credentials
    from googleapiclient.discovery import build
    from googleapiclient.http import MediaFileUpload

    creds = Credentials.from_authorized_user_info(json.loads(token_row.credentials_json), YOUTUBE_SCOPES)
    if creds.expired and creds.refresh_token:
        creds.refresh(Request())
        token_row.credentials_json = creds.to_json()
        db.commit()

    youtube = build("youtube", "v3", credentials=creds)

    title, description, tags = build_youtube_metadata(clip)

    # YouTube rejects a publishAt in the past; anything due within 2 minutes is published right away.
    if publish_at is not None:
        if publish_at.tzinfo is None:
            publish_at = publish_at.replace(tzinfo=timezone.utc)
        if publish_at <= datetime.now(timezone.utc) + timedelta(minutes=2):
            publish_at = None

    status_body: dict = {
        "privacyStatus": "private" if publish_at else "public",
        "selfDeclaredMadeForKids": False,
    }
    if publish_at is not None:
        dt = publish_at if publish_at.tzinfo else publish_at.replace(tzinfo=timezone.utc)
        status_body["publishAt"] = dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    body = {
        "snippet": {
            "title": title,
            "description": description,
            "tags": tags,
            "categoryId": "22",
        },
        "status": status_body,
    }

    media = MediaFileUpload(str(video_file), mimetype="video/mp4", chunksize=4 * 1024 * 1024, resumable=True)
    request = youtube.videos().insert(part="snippet,status", body=body, media_body=media)
    response = None
    while response is None:
        _, response = request.next_chunk()

    yt_id = str(response.get("id"))
    clip.youtube_video_id = yt_id
    clip.publish_status = "SCHEDULED" if publish_at else "PUBLISHED"
    clip.scheduled_at = publish_at or datetime.now(timezone.utc)
    clip.publish_error = None
    db.commit()
    return yt_id


def publish_due_clips(db: Session, settings: Settings, horizon_hours: int = 24 * 30) -> int:
    """
    Upload clips that are SCHEDULED but not yet on YouTube (scheduled while YouTube was disconnected,
    or auto-queued by Autopilot). YouTube holds them as private until publishAt, so anything inside
    the horizon is uploaded now with its publish time. Failures are marked FAILED so they are not
    retried forever; re-scheduling the clip queues it again.
    """
    if db.get(YouTubeToken, 1) is None:
        return 0
    horizon = datetime.now(timezone.utc) + timedelta(hours=horizon_hours)
    pending = list(
        db.scalars(
            select(Clip)
            .where(
                Clip.publish_status == "SCHEDULED",
                Clip.youtube_video_id.is_(None),
                Clip.scheduled_at.is_not(None),
                Clip.video_path.is_not(None),
            )
            .order_by(Clip.scheduled_at.asc())
        )
    )
    uploaded = 0
    for clip in pending:
        when = clip.scheduled_at if clip.scheduled_at.tzinfo else clip.scheduled_at.replace(tzinfo=timezone.utc)
        if when > horizon:
            continue
        try:
            upload_short_to_youtube(db, settings, clip, publish_at=when)
            uploaded += 1
        except Exception as exc:
            logger.warning("Scheduled upload failed for clip %s: %s", clip.id, exc)
            clip.publish_status = "FAILED"
            clip.publish_error = str(exc)[:1000]
            db.commit()
    return uploaded
