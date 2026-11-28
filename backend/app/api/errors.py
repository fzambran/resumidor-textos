from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.schemas.summarize import MAX_TEXT_CHARS, MAX_WORDS, MIN_WORDS


def _thousands(n: int) -> str:
    return f"{n:,}".replace(",", ".")


def validation_message(exc: RequestValidationError) -> str:
    """Traduce el primer error de validación de Pydantic a un mensaje claro en español."""
    error = exc.errors()[0]
    field = error["loc"][-1] if error["loc"] else None
    kind = error["type"]

    if field == "text":
        if kind in ("string_too_short", "text_blank"):
            return "Escribe o pega un texto para resumir."
        if kind == "string_too_long":
            return (
                "El texto es demasiado largo: el máximo es "
                f"{_thousands(MAX_TEXT_CHARS)} caracteres."
            )
    if field == "max_words":
        return f"El largo del resumen debe estar entre {MIN_WORDS} y {MAX_WORDS} palabras."
    return "La solicitud no es válida."


async def validation_exception_handler(request: Request, exc: RequestValidationError):
    # `detail` como texto, igual que los demás errores de la API, para que el frontend lo muestre.
    return JSONResponse(status_code=422, content={"detail": validation_message(exc)})
