from pydantic import BaseModel, Field, field_validator
from pydantic_core import PydanticCustomError

MAX_TEXT_CHARS = 500_000
MIN_WORDS = 1
MAX_WORDS = 100


class SummarizeRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=MAX_TEXT_CHARS)
    max_words: int = Field(10, ge=MIN_WORDS, le=MAX_WORDS)

    @field_validator("text")
    @classmethod
    def text_not_blank(cls, text: str) -> str:
        # Un texto con solo espacios pasa min_length, pero quedaría vacío al limpiarlo.
        if not text.strip():
            raise PydanticCustomError("text_blank", "El texto no puede estar en blanco.")
        return text


class SummarizeResponse(BaseModel):
    summary: str
