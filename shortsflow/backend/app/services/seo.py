"""YouTube SEO for a clip: title options, description, tags and hashtags."""
from collections import Counter
from datetime import datetime, timezone
import logging
import re

from pydantic import BaseModel

logger = logging.getLogger(__name__)

TITLE_LIMIT = 100        # YouTube's hard limit
TITLE_IDEAL = 60         # roughly what shows before the title is cut off on phones
TAGS_CHAR_LIMIT = 500    # YouTube's limit for all tags together
DESCRIPTION_LIMIT = 4500  # YouTube allows 5000; leave room for the hashtag line

SEO_SYSTEM_PROMPT = """You write the packaging for YouTube Shorts: titles, descriptions, tags and hashtags that
make people stop scrolling and that people actually search for.

Titles:
- Give 5 options in different styles: a curiosity gap, a bold claim, a question, a number or stakes, and a
  plain searchable one.
- Aim for 40-60 characters; never over 100. Put the most interesting words first.
- Be specific to what happens in this clip. Never promise something the clip does not show (that kills
  retention and trust). No ALL-CAPS titles; at most one emoji, and only if it adds something.
- Do not just repeat the first spoken sentence.

Description: 2-4 short lines. The first line hooks and uses the main search phrase naturally. Add context, then
end with a question that invites comments. No hashtags and no links in the description.

Tags: 10-15 phrases people would type into YouTube search, from specific to broad, all relevant to this clip
(names, places, topics). Together they must stay under 450 characters.

Hashtags: 3-5, starting with #Shorts, relevant to the clip, no spaces inside a hashtag.

Write in the same language as the transcript."""


class SeoPack(BaseModel):
    titles: list[str]
    description: str
    tags: list[str]
    hashtags: list[str]


def tags_char_count(tags: list[str]) -> int:
    """Characters YouTube counts: commas between tags, and quotes around tags that contain spaces."""
    return sum(len(t) + (2 if " " in t else 0) for t in tags) + max(0, len(tags) - 1)


def clean_tags(tags: list[str], limit: int = TAGS_CHAR_LIMIT) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for raw in tags:
        tag = re.sub(r"[<>,]", "", str(raw)).lstrip("#").strip()[:100]
        if not tag or tag.lower() in seen:
            continue
        if tags_char_count(out + [tag]) > limit:
            continue
        seen.add(tag.lower())
        out.append(tag)
    return out


def clean_hashtags(tags: list[str], limit: int = 5) -> list[str]:
    out = ["#Shorts"]
    for raw in tags:
        tag = "#" + re.sub(r"[^\w]", "", str(raw).lstrip("#"), flags=re.UNICODE)
        if len(tag) > 1 and tag.lower() not in {t.lower() for t in out}:
            out.append(tag)
    return out[:limit]


def clean_titles(titles: list[str]) -> list[str]:
    out: list[str] = []
    for raw in titles:
        title = " ".join(str(raw).split())
        if len(title) > TITLE_LIMIT:
            title = title[:TITLE_LIMIT].rsplit(" ", 1)[0].rstrip(" ,;:-")
        if title and title.lower() not in {t.lower() for t in out}:
            out.append(title)
    return out[:5]


def _finalise(pack: SeoPack, source: str, note: str | None) -> dict:
    return {
        "titles": clean_titles(pack.titles),
        "description": pack.description.strip()[:DESCRIPTION_LIMIT],
        "tags": clean_tags(pack.tags),
        "hashtags": clean_hashtags(pack.hashtags),
        "source": source,
        "note": note,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


# ------------------------------------------------------------------ basic suggestions (no Claude key)
_STOP = set("""a about above after again against all also am an and any are aren as at be because been before
being below between both but by can cannot could did do does doing don down during each few for from further
get got gonna gotta had has have having he her here hers him his how i if in into is it its itself just know
let like me more most my myself no nor not now of off oh ok okay on once only or other our ours out over own
really right said same say says she should so some such than that the their them then there these they this
those through to too um uh under until up us very was we well were what when where which while who whom why
will with would yeah yes you your yours going thing things want wanna yep give take make made time look come
came see saw need back way man guys guy nice good great cool wow whoa dang alright anyway actually literally
something someone everything everybody nothing maybe still even ever every much many lot lots little big gonna
tell told think thought mean means stuff kind sort today tomorrow yesterday one two three thank thanks please
hey hello bro dude okay ain't can't don't won't didn't doesn't isn't wasn't i'm you're we're they're it's that's
there's here's what's let's god gosh jesus omg lol haha hahaha lmao""".split())
# Never suggested as keywords, tags or hashtags: they hurt monetisation and reach.
_BLOCKED = {"fuck", "fucking", "fucked", "shit", "bullshit", "damn", "bitch", "ass", "asshole", "butt", "hell",
            "crap", "dick", "pussy", "sex", "sexy", "porn", "nude", "kill", "dead", "death", "gun", "drugs"}
_STRONG = {"never", "always", "insane", "crazy", "biggest", "worst", "best", "first", "last", "secret",
           "million", "impossible", "unbelievable", "shocking", "finally", "nobody", "everyone", "free"}


def _base(token: str) -> str:
    """A word without trailing punctuation or a possessive 's."""
    word = token.rstrip(".!?,")
    return re.sub(r"['’]s$", "", word) if len(word) > 3 else word


def _sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+", " ".join(text.split()))
    return [p.strip() for p in parts if len(p.split()) >= 3]


def _cap(word: str) -> str:
    return word[:1].upper() + word[1:]


def _shorten(text: str, limit: int = TITLE_IDEAL) -> str:
    text = text.strip().rstrip(".,;:")
    if len(text) <= limit:
        return text
    return text[:limit].rsplit(" ", 1)[0].rstrip(" ,;:-") + "..."


def basic_seo(clip_text: str, video_title: str = "", note: str | None = None) -> dict:
    """Suggestions made from the clip's own words, used when Claude is not available."""
    tokens = re.findall(r"[\w'’-]+[.!?,]?", clip_text, flags=re.UNICODE)
    words = [_base(t) for t in tokens]
    content = [w for w in words if w.lower() not in _STOP | _BLOCKED and len(w) >= 3 and not w.isdigit()]
    counts = Counter(w.lower() for w in content)
    # Names and places: always capitalised, never only at the start of a sentence or after "Oh," etc.
    lowered = {w.lower() for w in words if w[:1].islower()}
    mid_sentence = Counter(
        words[i] for i in range(1, len(words))
        if words[i][:1].isupper() and not tokens[i - 1].endswith((".", "!", "?", ","))
    )
    proper = Counter({
        w: n for w, n in mid_sentence.items()
        if w.lower() not in _STOP | _BLOCKED and w.lower() not in lowered and len(w) >= 3
    })
    keywords = [w for w, _ in proper.most_common(4)] + [w for w, _ in counts.most_common(12)]
    seen: set[str] = set()
    keywords = [k for k in keywords if not (k.lower() in seen or seen.add(k.lower()))]
    bigrams = Counter(
        f"{a.lower()} {b.lower()}" for a, b in zip(words, words[1:])
        if not {a.lower(), b.lower()} & (_STOP | _BLOCKED) and len(a) > 2 and len(b) > 2
    )
    phrases = [p for p, n in bigrams.most_common(6) if n >= 2]
    main = _cap(keywords[0]) if keywords else "This"

    def score(sentence: str) -> float:
        low = sentence.lower()
        tokens_ = sentence.split()
        if len(tokens_) < 5 or sum(t.isalpha() for t in tokens_) < 0.7 * len(tokens_):
            return -10.0  # fragments and broken numbers ("4 .5 ,000") make poor titles
        if any(re.sub(r"\W", "", t.lower()) in _BLOCKED for t in tokens_):
            return -5.0
        return (sum(counts.get(w.lower(), 0) for w in re.findall(r"[\w'’-]+", sentence)) / (len(sentence.split()) + 3)
                + 2 * bool(re.search(r"\d", sentence)) + 1.5 * sentence.endswith("?") + 1.0 * sentence.endswith("!")
                + 1.5 * any(w in low for w in _STRONG))

    ranked = [x for x in sorted(_sentences(clip_text), key=score, reverse=True) if score(x) > -5]
    hook = _shorten(ranked[0]) if ranked else f"You Won't Believe This {main} Moment"
    names = [w for w, _ in proper.most_common(2)]
    titles = [
        hook,
        f"Nobody Expected This {main} Moment",
        f"{main}... Wait For The End",
        f"{names[0]} vs {names[1]}: What Happened?" if len(names) == 2 else f"The Truth About {main}",
        _shorten(f"{video_title}: {hook}") if video_title and video_title.lower() not in hook.lower() else f"Watch What Happens With {main}",
    ]
    lines = [ranked[0] if ranked else hook]
    if len(ranked) > 1:
        lines.append(ranked[1])
    lines.append("What would you do? Tell us in the comments 👇")
    tags = keywords[:8] + phrases[:4] + ([video_title] if video_title else []) + ["shorts"]
    hashtags = [_cap(k) for k in keywords[:4]]
    return _finalise(SeoPack(titles=titles, description="\n\n".join(lines), tags=tags, hashtags=hashtags), "basic", note)


def generate_seo(clip_text: str, video_title: str, current_title: str, reason: str, language: str,
                 api_key: str, model: str) -> dict:
    """Viral-style SEO from Claude when a key is set; otherwise (or if Claude fails) basic suggestions."""
    if not clip_text.strip():
        raise ValueError("This clip has no transcript, so there is nothing to write SEO from.")
    if not api_key:
        return basic_seo(clip_text, video_title, note="Basic suggestions. Add ANTHROPIC_API_KEY for AI-written titles.")

    import anthropic

    from app.services.llm import ClaudeRefusal, claude_json

    prompt = (
        f"Original video: {video_title or 'unknown'}\n"
        f"Current clip title: {current_title or 'none'}\n"
        f"Why this clip was picked: {reason or 'n/a'}\n"
        f"Language code: {language or 'en'}\n\n"
        f"<transcript>\n{clip_text}\n</transcript>"
    )
    try:
        pack = claude_json(api_key, model, SEO_SYSTEM_PROMPT, prompt, SeoPack)
        return _finalise(pack, "claude", None)
    except ClaudeRefusal as exc:
        reason_text = f"Claude declined ({exc})"
    except anthropic.AuthenticationError:
        reason_text = "the Claude API key was rejected"
    except anthropic.RateLimitError:
        reason_text = "Claude is rate-limited right now"
    except anthropic.APIConnectionError:
        reason_text = "Claude could not be reached"
    except anthropic.APIStatusError as exc:
        reason_text = f"Claude returned an error ({exc.status_code})"
    except ValueError as exc:
        reason_text = str(exc)
    logger.warning("SEO from Claude failed: %s", reason_text)
    return basic_seo(clip_text, video_title, note=f"Basic suggestions: {reason_text}.")
