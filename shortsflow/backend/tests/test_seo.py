"""SEO suggestions, YouTube metadata limits, and how Claude is called (no network: the SDK is faked)."""
from types import SimpleNamespace

import anthropic
from fastapi.testclient import TestClient
import pytest

from app.database import SessionLocal, init_db
from app.models import Clip, Job
from app.pipeline import moments
from app.services import llm
from app.services.seo import SeoPack, basic_seo, clean_hashtags, clean_tags, generate_seo, tags_char_count
from app.services.youtube import build_youtube_metadata

TEXT = ("I just bought this pre-new Lamborghini and I will drive across Europe. Three days of driving from "
        "the grocery store to Chicago. Chicago, baby! Shut down the Lamborghini store? Nobody believed us. "
        "The Lamborghini has 640 horsepower and we spent 72 hours in it.")


class FakeClient:
    """Stands in for anthropic.Anthropic and records how it was called."""
    calls: list = []
    reply = None

    def __init__(self, api_key=None):
        def parse(**kw):
            FakeClient.calls.append(kw)
            return FakeClient.reply
        self.messages = SimpleNamespace(parse=parse)
        self.beta = SimpleNamespace(messages=SimpleNamespace(parse=parse))


@pytest.fixture
def fake_claude(monkeypatch):
    FakeClient.calls = []
    monkeypatch.setattr(anthropic, "Anthropic", FakeClient)
    return FakeClient


def _reply(parsed, stop="end_turn"):
    return SimpleNamespace(parsed_output=parsed, stop_reason=stop, stop_details=None)


def test_basic_suggestions_respect_youtube_limits():
    seo = basic_seo(TEXT, "Driving A Lamborghini Across Europe")
    assert seo["source"] == "basic" and len(seo["titles"]) == 5
    assert all(0 < len(t) <= 100 for t in seo["titles"])
    assert any("lamborghini" in t.lower() for t in seo["titles"])
    assert seo["hashtags"][0] == "#Shorts" and all(" " not in h for h in seo["hashtags"])
    assert "Lamborghini" in seo["tags"] and tags_char_count(seo["tags"]) <= 500
    assert "?" in seo["description"]


def test_tags_and_hashtags_are_cleaned():
    tags = clean_tags(["#Cars", "cars", "road trip", "a" * 120, "x<y>"] + [f"tag number {i}" for i in range(60)])
    assert tags[:2] == ["Cars", "road trip"] and tags_char_count(tags) <= 500 and "xy" in tags
    assert clean_hashtags(["cars", "#road trip", "Cars!", "#shorts"]) == ["#Shorts", "#cars", "#roadtrip"]


def test_without_a_key_no_claude_call_is_made(fake_claude):
    seo = generate_seo(TEXT, "v", "t", "r", "en", api_key="", model="claude-sonnet-5-5")
    assert seo["source"] == "basic" and "ANTHROPIC_API_KEY" in seo["note"] and fake_claude.calls == []


def test_claude_answer_is_cleaned_and_uses_refusal_fallbacks(fake_claude):
    fake_claude.reply = _reply(SeoPack(
        titles=["I Drove A Lamborghini For 72 Hours Straight", "x" * 150, "I Drove A Lamborghini For 72 Hours Straight"],
        description="We drove a Lamborghini across Europe.\n\nWould you do it?",
        tags=["lamborghini road trip", "#supercar", "supercar"], hashtags=["Lamborghini", "#Supercars"]))
    seo = generate_seo(TEXT, "v", "t", "r", "en", api_key="k", model="claude-sonnet-5-5")
    assert seo["source"] == "claude" and seo["note"] is None
    assert len(seo["titles"]) == 2 and all(len(t) <= 100 for t in seo["titles"])  # deduped and shortened
    assert seo["tags"] == ["lamborghini road trip", "supercar"]
    assert seo["hashtags"] == ["#Shorts", "#Lamborghini", "#Supercars"]
    call = fake_claude.calls[0]
    assert call["output_format"] is SeoPack and "tool_choice" not in call
    assert call["fallbacks"] == "default" and call["betas"] == [llm.FALLBACK_BETA]


def test_models_without_fallbacks_use_the_plain_endpoint(fake_claude):
    fake_claude.reply = _reply(SeoPack(titles=["A"], description="d", tags=[], hashtags=[]))
    generate_seo(TEXT, "v", "t", "r", "en", api_key="k", model="claude-haiku-5-5")
    assert "fallbacks" not in fake_claude.calls[0] and "betas" not in fake_claude.calls[0]


def test_a_refusal_falls_back_to_basic_suggestions(fake_claude):
    fake_claude.reply = _reply(None, stop="refusal")
    seo = generate_seo(TEXT, "v", "t", "r", "en", api_key="k", model="claude-sonnet-5-5")
    assert seo["source"] == "basic" and "declined" in seo["note"] and seo["titles"]


def test_clip_picking_uses_structured_output_not_forced_tools(fake_claude):
    fake_claude.reply = _reply(moments.MomentList(moments=[moments.Moment(
        start_sec=1, end_sec=40, virality_score=88, hook_title="h", title="t", description="d",
        hashtags=["#a"], reason="r")]))
    out = moments._call_claude_window([{"start": 0, "end": 50, "text": TEXT}], 20, 60, 3, "k", "claude-sonnet-5-5")
    assert out[0]["virality_score"] == 88
    call = fake_claude.calls[0]
    assert call["output_format"] is moments.MomentList and "tool_choice" not in call and "tools" not in call


def test_youtube_metadata_never_cuts_the_title_and_keeps_tags_in_limits():
    long_title = "I Drove A Brand New Lamborghini Across Europe For Three Days And This Is What Happened In The End!"
    clip = SimpleNamespace(title=long_title, description="Watch till the end.",
                           hashtags=["#Lamborghini", "cars"], tags=["lamborghini road trip"] + [f"tag {i}" for i in range(80)])
    title, desc, tags = build_youtube_metadata(clip)
    assert title == long_title  # no room for " #Shorts", so the real title is kept whole
    assert desc.endswith("#Shorts #Lamborghini #cars")
    assert tags[0] == "lamborghini road trip" and tags_char_count(tags) <= 500
    short = SimpleNamespace(title="Lamborghini Road Trip", description="", hashtags=[], tags=[])
    assert build_youtube_metadata(short)[0] == "Lamborghini Road Trip #Shorts"


def test_seo_endpoint_saves_suggestions_and_tags_can_be_saved():
    init_db()
    with SessionLocal() as db:
        job = Job(title="Europe Trip", source_type="url", source_input="x", status="COMPLETED")
        db.add(job)
        db.commit()
        clip = Clip(job_id=job.id, rank=1, start_sec=0, end_sec=30, title="t", status="READY",
                    words=[{"word": w, "start": i * 0.3, "end": i * 0.3 + 0.2} for i, w in enumerate(TEXT.split())])
        empty = Clip(job_id=job.id, rank=2, start_sec=0, end_sec=30, title="e", status="READY", words=[])
        db.add_all([clip, empty])
        db.commit()
        cid, eid = clip.id, empty.id
    from app.main import app

    with TestClient(app) as client:
        res = client.post(f"/api/clips/{cid}/seo")
        assert res.status_code == 200 and res.json()["source"] == "basic" and len(res.json()["titles"]) == 5
        assert client.get(f"/api/clips/{cid}").json()["seo"]["titles"] == res.json()["titles"]
        saved = client.patch(f"/api/clips/{cid}", json={"tags": ["#Lamborghini", "lamborghini", "road trip"]}).json()
        assert saved["tags"] == ["Lamborghini", "road trip"]
        assert client.post(f"/api/clips/{eid}/seo").status_code == 400
        assert client.post("/api/clips/missing/seo").status_code == 404


def test_the_real_sdk_builds_and_reads_the_request(monkeypatch):
    """Runs the real Anthropic SDK against a fake HTTP server: checks the JSON sent and that the reply parses."""
    import json

    import httpx2 as httpx  # the SDK uses the httpx2 package

    sent = []
    answer = {"titles": ["I Drove A Lamborghini For 72 Hours"], "description": "d", "tags": ["cars"], "hashtags": ["#Cars"]}

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append((request.url.path, dict(request.headers), json.loads(request.content)))
        return httpx.Response(200, json={
            "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-sonnet-5-5",
            "content": [{"type": "text", "text": json.dumps(answer)}],
            "stop_reason": "end_turn", "stop_sequence": None, "usage": {"input_tokens": 1, "output_tokens": 1},
        })

    real = anthropic.Anthropic
    monkeypatch.setattr(anthropic, "Anthropic",
                        lambda api_key=None: real(api_key=api_key, http_client=httpx.Client(transport=httpx.MockTransport(handler))))
    seo = generate_seo(TEXT, "v", "t", "r", "en", api_key="k", model="claude-sonnet-5-5")
    assert seo["source"] == "claude", seo["note"]
    assert seo["titles"] == answer["titles"]
    path, headers, body = sent[0]
    assert path == "/v1/messages"
    assert llm.FALLBACK_BETA in headers.get("anthropic-beta", "")
    assert body["fallbacks"] == "default" and "tool_choice" not in body
    schema = body["output_config"]["format"]["schema"]
    assert body["output_config"]["format"]["type"] == "json_schema"
    assert set(schema["required"]) == {"titles", "description", "tags", "hashtags"}


def test_basic_suggestions_skip_swear_words_and_broken_lines():
    text = ("What the fuck? 4 .5 ,000, 12 grand. Get your Butt in here. India and Pakistan played the final in "
            "Dubai last night. Pakistan won it in the last over and India could not believe it.")
    seo = basic_seo(text)
    joined = " ".join(seo["titles"] + seo["tags"] + seo["hashtags"]).lower()
    assert "fuck" not in joined and "butt" not in joined and ",000" not in seo["titles"][0]
    versus = next(t for t in seo["titles"] if " vs " in t)  # only built from two real names
    assert set(versus.replace(": What Happened?", "").split(" vs ")) <= {"India", "Pakistan", "Dubai"}


def test_basic_seo_strips_leading_filler_words():
    text = ("So, um, basically we tested a custom electric rocket across Nevada. "
            "Nobody thought the battery could survive 14 minutes in extreme desert heat.")
    seo = basic_seo(text)
    assert not seo["titles"][0].lower().startswith(("so", "um", "basically"))
    assert "?" in seo["description"]


def test_groq_seo_fallback_when_anthropic_absent(monkeypatch):
    import httpx
    import json as _json

    payload = {
        "titles": [
            "72 Hours Inside A 640HP Lamborghini",
            "Why Everyone Doubted Our Europe Road Trip",
            "Can A Supercar Survive 3 Days Nonstop?",
            "640 Horsepower From Grocery Store To Chicago",
            "Driving A Lamborghini Across Europe",
        ],
        "description": "We pushed a 640HP Lamborghini across Europe for 72 straight hours.\n\nWould you ever attempt this trip?",
        "tags": ["lamborghini", "road trip", "supercar"],
        "hashtags": ["#Shorts", "#Lamborghini", "#Supercar"],
    }

    def fake_post(url, headers=None, json=None, timeout=None):
        req = httpx.Request("POST", url)
        return httpx.Response(200, request=req, json={"choices": [{"message": {"content": _json.dumps(payload)}}]})

    monkeypatch.setattr(httpx, "post", fake_post)
    seo = generate_seo(TEXT, "Europe Trip", "t", "r", "en", api_key="", model="claude-sonnet-5-5", groq_api_key="gsk_test")
    assert seo["source"] == "groq"
    assert seo["titles"][0] == "72 Hours Inside A 640HP Lamborghini"
    assert "Would you ever attempt" in seo["description"]
    assert seo["hashtags"][0] == "#Shorts"


def test_heuristic_moments_produce_structured_title_and_description():
    segs = [
        {"start": 0.0, "end": 12.0, "text": "So, like, I bought a brand new Lamborghini for our Europe trip!"},
        {"start": 12.0, "end": 28.0, "text": "Nobody believed 640 horsepower could drive 72 hours to Chicago."},
    ]
    cands = moments._heuristic_moments([], segs, duration_sec=28.0, min_dur=15.0, max_dur=45.0, num_clips=2)
    assert len(cands) >= 1
    first = cands[0]
    assert 0 < len(first["title"]) <= 95
    assert not first["title"].lower().startswith("so,")
    assert "?" in first["description"]
    assert first["hashtags"][0] == "#Shorts"
    assert isinstance(first.get("tags"), list) and len(first["tags"]) > 0
