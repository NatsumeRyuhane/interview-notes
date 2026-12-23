"""OpenRouter transport and validation for pre-filtered model inputs."""

import json
import os
from collections.abc import Callable

import httpx
from fastapi import HTTPException

from app.generation import prompts
from app.schemas.generation import FollowContext, FollowOutput, PrepareContext, PrepareOutput


def _outline_shape(node: dict) -> dict:
    """Keep structure and vocabulary. Nested bounds and cross-field rules run locally."""
    shape = {
        k: node[k]
        for k in ("type", "enum", "$ref", "required", "additionalProperties")
        if k in node
    }
    for key in ("$defs", "properties"):
        if key in node:
            shape[key] = {name: _outline_shape(child) for name, child in node[key].items()}
    if "items" in node:
        shape["items"] = _outline_shape(node["items"])
    if "anyOf" in node:
        shape["anyOf"] = [_outline_shape(option) for option in node["anyOf"]]
    return shape


def _preparation_schema() -> dict:
    schema = PrepareOutput.model_json_schema()
    # All ref alternatives are strings. Only the server knows which refs actually exist.
    schema["$defs"]["Basis"]["properties"]["ref"] = {"type": "string"}
    answer = schema["$defs"]["ReferenceAnswer"]
    del answer["properties"]["source"]
    answer["required"].remove("source")
    return _outline_shape(schema)


def _parse_preparation(content: str) -> PrepareOutput:
    draft = json.loads(content)
    for section in draft["sections"]:
        for starter in section["starters"]:
            answer = starter["reference_answer"]
            if isinstance(answer, dict):
                # Never overwrite a conflicting claim. The original Literal must reject it.
                answer.setdefault("source", "model_unverified")
    return PrepareOutput.model_validate(draft)


def contract_payload(model: str, context: PrepareContext | FollowContext) -> dict:
    """Build a structured payload from the approved public guides and source fields."""
    if isinstance(context, PrepareContext):
        output = PrepareOutput
        schema = _preparation_schema()
        task = prompts.PREPARATION
    elif isinstance(context, FollowContext):
        output = FollowOutput
        schema = FollowOutput.model_json_schema()
        task = prompts.FOLLOW_UP
    else:
        raise TypeError("expected validated generation context")

    instructions = prompts.system_prompt(task, context.allowed_tag_ids)
    data = json.dumps(context.model_dump(mode="json", exclude_unset=True), ensure_ascii=False)
    if len(data) > 60000:
        raise HTTPException(413, "本次材料过长，请精简后再生成。")
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": instructions},
            {"role": "user", "content": data},
        ],
        "provider": {"require_parameters": True},
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": output.__name__,
                "strict": True,
                "schema": schema,
            },
        },
    }
    if output is PrepareOutput:
        payload["max_tokens"] = 8192
    # Helium can spend the entire live response window reasoning before emitting JSON.
    # Other configured providers may reject this parameter under require_parameters.
    if model == "google/gemini-helium":
        payload["reasoning"] = {"effort": "minimal"}
        if output is FollowOutput:
            payload["max_tokens"] = 3072
    return payload


def _configuration() -> tuple[str, str]:
    key, model = os.getenv("OPENROUTER_API_KEY"), os.getenv("OPENROUTER_MODEL")
    if not key or not model:
        raise HTTPException(503, "智能建议暂不可用，可以手动提问和记录。")
    return key, model


def prepare(context: PrepareContext) -> PrepareOutput:
    key, model = _configuration()
    return _send(key, contract_payload(model, context), _parse_preparation, timeout=50)


def follow_up(context: FollowContext) -> FollowOutput:
    key, model = _configuration()
    return _send(
        key, contract_payload(model, context), FollowOutput.model_validate_json, timeout=20
    )


def _send[T](key: str, payload: dict, parse: Callable[[str], T], *, timeout: int) -> T:
    try:
        with httpx.Client(timeout=timeout) as client:
            response = client.post(
                "https://openrouter.ai/api/v1/chat/completions",
                headers={"Authorization": f"Bearer {key}"},
                json=payload,
            )
            response.raise_for_status()
            return parse(response.json()["choices"][0]["message"]["content"])
    except httpx.HTTPError, ValueError, KeyError, IndexError, TypeError, RecursionError:
        raise HTTPException(502, "暂时无法生成可靠建议，请稍后重试。") from None
