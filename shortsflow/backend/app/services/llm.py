"""One place that calls Claude for JSON answers checked against a Pydantic model."""
import logging
from typing import TypeVar

from pydantic import BaseModel

logger = logging.getLogger(__name__)

T = TypeVar("T", bound=BaseModel)

# Models that accept server-side refusal fallbacks ("default" routes by refusal category).
FALLBACK_MODELS = {"claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"}
FALLBACK_BETA = "server-side-fallback-2026-07-01"


class ClaudeRefusal(RuntimeError):
    """Claude declined the request (stop_reason == "refusal")."""


def claude_json(api_key: str, model: str, system: str, prompt: str, schema: type[T], max_tokens: int = 16000) -> T:
    """
    Ask Claude for a structured answer. Uses structured outputs, so the reply always matches `schema`
    (forced tool_choice is rejected by current models). Raises ClaudeRefusal, or the SDK's own errors.
    """
    import anthropic

    client = anthropic.Anthropic(api_key=api_key)
    request = {
        "model": model,
        "max_tokens": max_tokens,
        "system": system,
        "messages": [{"role": "user", "content": prompt}],
        "output_format": schema,
    }
    if model in FALLBACK_MODELS:
        # If a safety classifier declines, the API retries on a fallback model inside the same call.
        response = client.beta.messages.parse(**request, betas=[FALLBACK_BETA], fallbacks="default")
    else:
        response = client.messages.parse(**request)
    if response.stop_reason == "refusal":
        details = getattr(response, "stop_details", None)
        raise ClaudeRefusal(getattr(details, "explanation", None) or "Claude declined this request.")
    parsed = response.parsed_output
    if parsed is None:
        raise ValueError(f"Claude returned no usable answer (stop_reason={response.stop_reason}).")
    return parsed
