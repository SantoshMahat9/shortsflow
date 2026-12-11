from datetime import date, datetime, timedelta, timezone
import json
import logging
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models import AppAuth, AutomationSettings, Clip, Notification, YouTubeToken
from app.services.crypto import decrypt_secret, encrypt_secret

logger = logging.getLogger(__name__)

YOUTUBE_SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",
]


def _secret_key(db: Session, settings: Settings) -> str:
    if settings.SESSION_SECRET:
        return settings.SESSION_SECRET
    row = db.get(AppAuth, 1)
    if row and row.session_secret:
        return row.session_secret
    return settings.APP_PASSWORD or "shortsflow-local-secret"


def record_notification(
    db: Session,
    kind: str,
    title: str,
    message: str,
    job_id: str | None = None,
    clip_id: str | None = None,
) -> Notification:
    note = Notification(
        kind=kind,
        title=title[:200],
        message=message[:1000],
        job_id=job_id,
        clip_id=clip_id,
    )
    db.add(note)
    db.commit()
    db.refresh(note)
    return note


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


def _parse_time_slots(slots: list[str] | None, fallback_hour: int = 15) -> list[tuple[int, int]]:
    parsed: list[tuple[int, int]] = []
    for raw in slots or []:
        parts = str(raw).strip().split(":")
        if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
            h, m = int(parts[0]), int(parts[1])
            if 0 <= h <= 23 and 0 <= m <= 59 and (h, m) not in parsed:
                parsed.append((h, m))
    if not parsed:
        parsed.append((max(0, min(23, int(fallback_hour))), 0))
    return sorted(parsed)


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


def _has_time_collision(
    db: Session,
    candidate_utc: datetime,
    exclude_clip_id: str | None = None,
    min_gap_minutes: int = 15,
) -> bool:
    """Prevent scheduling two Shorts within the collision window."""
    clips = list(db.scalars(select(Clip).where(Clip.scheduled_at.is_not(None))))
    for c in clips:
        if exclude_clip_id and c.id == exclude_clip_id:
            continue
        if c.publish_status in ("SCHEDULED", "PUBLISHED") and c.scheduled_at is not None:
            dt = c.scheduled_at if c.scheduled_at.tzinfo else c.scheduled_at.replace(tzinfo=timezone.utc)
            if abs((dt - candidate_utc).total_seconds()) < min_gap_minutes * 60:
                return True
    return False


def find_next_available_slot(
    db: Session,
    daily_limit: int,
    preferred_hour: int = 15,
    start_from: datetime | None = None,
    tz_name: str | None = "UTC",
    time_slots: list[str] | None = None,
    preferred_days: list[int] | None = None,
) -> datetime:
    """Earliest future non-colliding slot respecting daily_limit, time_slots, preferred_days, and timezone."""
    zone = resolve_zone(tz_name)
    now = start_from or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    local_now = now.astimezone(zone)

    allowed_days = set(preferred_days) if preferred_days else {0, 1, 2, 3, 4, 5, 6}
    parsed_slots = _parse_time_slots(time_slots, preferred_hour)

    for day_offset in range(0, 90):
        candidate_day = (local_now + timedelta(days=day_offset)).date()
        if candidate_day.weekday() not in allowed_days:
            continue
        count = count_posts_on_date(db, candidate_day, tz_name=tz_name)
        if count >= max(1, daily_limit):
            continue

        # Build candidate local timestamps from configured slots, plus overflow staggered 45m offsets.
        candidates_local: list[datetime] = [
            datetime(candidate_day.year, candidate_day.month, candidate_day.day, h, m, 0, tzinfo=zone)
            for h, m in parsed_slots
        ]
        last_h, last_m = parsed_slots[-1]
        last_dt = datetime(candidate_day.year, candidate_day.month, candidate_day.day, last_h, last_m, 0, tzinfo=zone)
        for extra_idx in range(1, max(1, daily_limit) + 1):
            extra_dt = last_dt + timedelta(minutes=extra_idx * 45)
            if extra_dt.date() == candidate_day:
                candidates_local.append(extra_dt)

        for slot_local in candidates_local:
            slot_utc = slot_local.astimezone(timezone.utc)
            if slot_utc <= now:
                continue
            if not _has_time_collision(db, slot_utc):
                return slot_utc

        fallback_utc = (now + timedelta(minutes=10 + count * 15)).astimezone(timezone.utc)
        if fallback_utc.astimezone(zone).date() == candidate_day and not _has_time_collision(db, fallback_utc):
            return fallback_utc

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


def _fetch_channel_info(creds) -> dict:
    from googleapiclient.discovery import build

    youtube = build("youtube", "v3", credentials=creds)
    resp = youtube.channels().list(part="snippet,statistics", mine=True).execute()
    items = resp.get("items") or []
    if not items:
        return {}
    ch = items[0]
    snip = ch.get("snippet") or {}
    stats = ch.get("statistics") or {}
    thumbs = snip.get("thumbnails") or {}
    avatar = (thumbs.get("high") or thumbs.get("medium") or thumbs.get("default") or {}).get("url")
    return {
        "channel_id": ch.get("id"),
        "channel_title": snip.get("title") or "Connected YouTube Channel",
        "channel_avatar": avatar,
        "channel_handle": snip.get("customUrl"),
        "subscriber_count": int(stats["subscriberCount"]) if stats.get("subscriberCount") and not stats.get("hiddenSubscriberCount") else None,
        "video_count": int(stats["videoCount"]) if stats.get("videoCount") else None,
    }


def save_youtube_credentials(db: Session, settings: Settings, creds) -> YouTubeToken:
    """Encrypt and store YouTube OAuth credentials + channel snippet/statistics."""
    channel_title = "Connected YouTube Channel"
    channel_meta: dict = {}
    try:
        channel_meta = _fetch_channel_info(creds)
        channel_title = channel_meta.get("channel_title") or channel_title
    except Exception as exc:
        logger.warning("Could not fetch YouTube channel profile during OAuth (%s)", exc)

    encrypted = encrypt_secret(creds.to_json(), _secret_key(db, settings))
    existing = db.get(YouTubeToken, 1)
    scopes = list(getattr(creds, "scopes", None) or YOUTUBE_SCOPES)
    if existing:
        existing.channel_title = channel_title
        existing.channel_id = channel_meta.get("channel_id")
        existing.channel_avatar = channel_meta.get("channel_avatar")
        existing.channel_handle = channel_meta.get("channel_handle")
        existing.subscriber_count = channel_meta.get("subscriber_count")
        existing.video_count = channel_meta.get("video_count")
        existing.scopes = scopes
        existing.token_valid = True
        existing.credentials_json = encrypted
        row = existing
    else:
        row = YouTubeToken(
            id=1,
            channel_title=channel_title,
            channel_id=channel_meta.get("channel_id"),
            channel_avatar=channel_meta.get("channel_avatar"),
            channel_handle=channel_meta.get("channel_handle"),
            subscriber_count=channel_meta.get("subscriber_count"),
            video_count=channel_meta.get("video_count"),
            scopes=scopes,
            token_valid=True,
            credentials_json=encrypted,
        )
        db.add(row)
    db.commit()
    db.refresh(row)
    return row


def verify_youtube_connection(db: Session, settings: Settings) -> dict:
    """Refresh stored OAuth token if expired and refresh live channel profile & subscriber metrics."""
    token_row = db.get(YouTubeToken, 1)
    if token_row is None:
        return get_youtube_connection_status(db, settings)

    from google.auth.transport.requests import Request
    from google.oauth2.credentials import Credentials

    try:
        raw_json = decrypt_secret(token_row.credentials_json, _secret_key(db, settings))
        creds = Credentials.from_authorized_user_info(json.loads(raw_json), YOUTUBE_SCOPES)
        if creds.expired and creds.refresh_token:
            creds.refresh(Request())
            token_row.credentials_json = encrypt_secret(creds.to_json(), _secret_key(db, settings))
        meta = _fetch_channel_info(creds)
        if meta:
            token_row.channel_title = meta.get("channel_title") or token_row.channel_title
            token_row.channel_id = meta.get("channel_id") or token_row.channel_id
            token_row.channel_avatar = meta.get("channel_avatar") or token_row.channel_avatar
            token_row.channel_handle = meta.get("channel_handle") or token_row.channel_handle
            token_row.subscriber_count = meta.get("subscriber_count")
            token_row.video_count = meta.get("video_count")
        token_row.token_valid = True
        db.commit()
    except Exception as exc:
        logger.warning("YouTube token verification failed (%s)", exc)
        token_row.token_valid = False
        db.commit()

    return get_youtube_connection_status(db, settings)


def get_youtube_connection_status(db: Session, settings: Settings) -> dict:
    token = db.get(YouTubeToken, 1)
    return {
        "oauth_configured": bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET),
        "connected": token is not None,
        "channel_title": token.channel_title if token else None,
        "channel_id": token.channel_id if token else None,
        "channel_avatar": token.channel_avatar if token else None,
        "channel_handle": token.channel_handle if token else None,
        "subscriber_count": token.subscriber_count if token else None,
        "video_count": token.video_count if token else None,
        "scopes": list(token.scopes or []) if token else [],
        "token_valid": bool(token.token_valid) if token else False,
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
    privacy_status: str | None = None,
) -> str:
    """Upload a rendered 9:16 MP4 clip to YouTube Data API v3 via stored OAuth2 credentials."""
    if clip.youtube_video_id and clip.publish_status in ("PUBLISHED", "SCHEDULED"):
        raise ValueError(f"Clip is already uploaded to YouTube (video {clip.youtube_video_id}).")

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

    secret_key = _secret_key(db, settings)
    raw_json = decrypt_secret(token_row.credentials_json, secret_key)
    creds = Credentials.from_authorized_user_info(json.loads(raw_json), YOUTUBE_SCOPES)
    if creds.expired and creds.refresh_token:
        creds.refresh(Request())
        token_row.credentials_json = encrypt_secret(creds.to_json(), secret_key)
        token_row.token_valid = True
        db.commit()

    youtube = build("youtube", "v3", credentials=creds)

    title, description, tags = build_youtube_metadata(clip)
    effective_privacy = (privacy_status or clip.privacy_status or "public").lower()
    if effective_privacy not in ("public", "unlisted", "private"):
        effective_privacy = "public"

    # YouTube rejects a publishAt in the past; anything due within 2 minutes is published right away.
    if publish_at is not None:
        if publish_at.tzinfo is None:
            publish_at = publish_at.replace(tzinfo=timezone.utc)
        if publish_at <= datetime.now(timezone.utc) + timedelta(minutes=2):
            publish_at = None

    # YouTube Data API requires privacyStatus="private" when setting a future publishAt timestamp.
    api_privacy = "private" if publish_at is not None else effective_privacy
    status_body: dict = {
        "privacyStatus": api_privacy,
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
    clip.privacy_status = effective_privacy
    clip.publish_status = "SCHEDULED" if publish_at else "PUBLISHED"
    clip.scheduled_at = publish_at or datetime.now(timezone.utc)
    clip.uploaded_at = datetime.now(timezone.utc)
    clip.publish_error = None
    db.commit()

    record_notification(
        db,
        kind="success",
        title="YouTube Upload Scheduled" if publish_at else "Published to YouTube",
        message=f'"{clip.title}" ({effective_privacy}) uploaded as YouTube video {yt_id}.',
        job_id=clip.job_id,
        clip_id=clip.id,
    )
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
            record_notification(
                db,
                kind="error",
                title="Scheduled YouTube Upload Failed",
                message=f'"{clip.title}": {str(exc)[:300]}',
                job_id=clip.job_id,
                clip_id=clip.id,
            )
    return uploaded
