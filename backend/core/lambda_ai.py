import json
from contextlib import closing

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError, ConnectTimeoutError, ReadTimeoutError
from django.conf import settings

from .gemini import AIError


def explain_note(note_content, messages):
    """Adapt the lesson Lambda's direct-invocation contract to a chat message."""
    arn = settings.CP317_LESSON_LAMBDA_ARN
    region = settings.CP317_LESSON_LAMBDA_REGION
    if not arn or not region:
        raise AIError("Chat is temporarily unavailable. Please try again later.", "unavailable")

    text = json.dumps({"note": note_content, "messages": messages}, ensure_ascii=False)
    payload = json.dumps({"action": "chat", "text": text}, ensure_ascii=False).encode("utf-8")
    try:
        with closing(boto3.client(
            "lambda",
            region_name=region,
            config=Config(connect_timeout=3, read_timeout=60, retries={"total_max_attempts": 1}),
        )) as client:
            response = client.invoke(FunctionName=arn, InvocationType="RequestResponse", Payload=payload)
            with closing(response["Payload"]) as stream:
                if response.get("FunctionError"):
                    raise AIError()
                result = json.loads(stream.read())
    except (ConnectTimeoutError, ReadTimeoutError) as exc:
        raise AIError("AI took too long. Please try again.", "timeout") from exc
    except (BotoCoreError, ClientError) as exc:
        raise AIError("Chat is temporarily unavailable. Please try again later.", "unavailable") from exc
    except (KeyError, ValueError) as exc:
        raise AIError() from exc

    if not isinstance(result, dict) or result.get("statusCode") != 200 or result.get("action") != "chat":
        raise AIError()
    content = result.get("result")
    if not isinstance(content, dict) or not isinstance(content.get("answer"), str):
        raise AIError()
    return {"role": "assistant", "content": content["answer"]}
