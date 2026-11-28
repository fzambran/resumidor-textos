from pydantic import BaseModel, Field

MAX_TEXT_CHARS = 500_000
MIN_WORDS = 1
MAX_WORDS = 100


class SummarizeRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=MAX_TEXT_CHARS)
    max_words: int = Field(10, ge=MIN_WORDS, le=MAX_WORDS)


class SummarizeResponse(BaseModel):
    summary: str
