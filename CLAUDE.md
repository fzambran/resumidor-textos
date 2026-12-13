# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Proyecto

Aplicación web que resume textos con la API de Claude. Monorepo con dos partes independientes:
- `backend/`: Python + FastAPI, dependencias gestionadas con `uv`.
- `frontend/`: React + TypeScript + Vite, con npm.

## Comandos

Backend (ejecutar desde `backend/`):
```bash
uv sync                                         # instalar dependencias (incluye grupo dev)
uv run uvicorn app.main:app --reload --port 8000  # servidor de desarrollo
uv run pytest                                   # todos los tests
uv run pytest tests/test_summarize_api.py::test_summarize_ok  # un test
uv run ruff check .                             # lint
```

Frontend (ejecutar desde `frontend/`):
```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check (tsc -b) + build
npm test         # vitest (todos)
npx vitest run src/services/api.test.ts  # un archivo de test
```

Credenciales: copiar `.env.example` a `.env` en la raíz y definir `ANTHROPIC_API_KEY` (o usar un perfil de `ant auth login`). `backend/app/config.py` lee `../.env` y `.env`.

## Arquitectura

Flujo de una petición: `TextInput` → hook `useSummarize` → `services/api.ts` → `POST /api/summarize` → `api/routes/summarize.py` → `services/summarizer.py` → API de Claude.

- **Capas del backend:** las rutas (`app/api/routes/`) solo validan y traducen errores a HTTP; la lógica y la llamada a Claude viven en `app/services/summarizer.py`. Los errores de negocio se lanzan como `SummarizerError` (→ 422); los errores del SDK `anthropic` se mapean a 429/500/502 en la ruta. Los errores de validación de Pydantic se traducen en `app/api/errors.py` a un mensaje en español. Regla: toda respuesta de error lleva `detail` como texto legible para el usuario, porque el frontend lo muestra tal cual; `services/api.ts` solo pone mensajes propios si no hay red o si la respuesta no trae `detail` (p. ej. 502 vacío del proxy con el backend caído).
- **Contrato API compartido:** `backend/app/schemas/summarize.py` (Pydantic) y `frontend/src/types/summary.ts` deben mantenerse sincronizados a mano: `{ text, max_words }` con `max_words` entre 1 y 100 (por defecto 10), que es el rango de la barra de la UI.
- **UI:** una sola página (`pages/SummarizePage.tsx`) que mantiene el estado; los componentes son presentacionales. Reglas del diseño: los controles se deshabilitan con la entrada vacía, y si la entrada está vacía el cuadro de salida vuelve a mostrar su placeholder. El botón "Pegar" copia el resumen al portapapeles. "Borrar" limpia la entrada y el resumen, y devuelve el foco a la entrada (si no, se perdería al deshabilitarse el botón). Mientras carga o hay un error, un overlay cubre la salida y se bloquea la entrada. "Descartar error" cierra el overlay y limpia el resumen, pero conserva el texto de entrada para poder reintentar y le devuelve el foco. Los botones deshabilitados se ven en gris sólido, sin `opacity`, y toman su color (azul, celeste o rosa) al habilitarse. Los estilos están todos en `src/index.css`.
- **Proxy en desarrollo:** `vite.config.ts` redirige `/api` a `localhost:8000`, así que el frontend usa rutas relativas. En producción se puede fijar `VITE_API_URL`. CORS del backend se configura con `CORS_ORIGINS`.
- **Despliegue:** el frontend se publica en GitHub Pages con `.github/workflows/deploy-frontend.yml` (usa la variable de repo `VITE_API_URL` y fija `BASE_PATH=/<repo>/`), y el backend en Render con `render.yaml` (`rootDir: backend`). Ojo: como cada commit se hace `push` a `main`, todo cambio en `frontend/` o `backend/` se publica solo. `BASE_PATH` debe seguir siendo `/` por defecto para no romper `npm run dev`.
- **La credencial de Claude solo vive en el backend**; el frontend nunca llama a Claude directamente.

## Llamada a Claude (`services/summarizer.py`)

- Usa `AsyncAnthropic` con `beta.messages.stream(...)` + `get_final_message()` para no tener timeouts con textos largos.
- Modelo por defecto `claude-opus-5-5` y `effort` `low`, configurables con `CLAUDE_MODEL` y `SUMMARY_EFFORT`. En este modelo el thinking no se puede desactivar (`thinking: disabled` o `budget_tokens` dan 400); la profundidad se controla solo con `effort`.
- Tiene activado el fallback del lado del servidor (`betas=["server-side-fallback-2026-07-01"]`, `fallbacks="default"`); si aun así `stop_reason == "refusal"`, se lanza `SummarizerError`.
- No se puede prellenar el mensaje del asistente (prefill): da 400. Para controlar el formato, usar el system prompt.
- Los tests nunca llaman a la API real: hacen `monkeypatch` de `summarizer.summarize`.

## Tests del frontend

- Vitest con jsdom y Testing Library (configurado en `vite.config.ts`, setup en `src/test/setup.ts`). Los tests van junto a cada archivo (`*.test.ts(x)`).
- `SummarizePage.test.tsx` cubre las reglas del diseño de la UI y hace `vi.mock("../services/api")`, así que nunca llama al backend.
- `userEvent.setup()` instala un portapapeles simulado; para probar "Pegar", leer con `navigator.clipboard.readText()`.

## Commits

Un hook `Stop` (`.claude/hooks/exigir-commit.sh`) impide terminar una respuesta con cambios sin commitear. Cada cambio debe quedar documentado así:

- Formato Conventional Commits en español: `tipo(alcance): resumen breve` (máx. ~70 caracteres, en imperativo).
  - Tipos: `feat`, `fix`, `refactor`, `docs`, `test`, `style`, `chore`.
  - Alcances habituales: `backend`, `frontend`, `api`, `ui`, `summarizer`, `config`.
- Cuerpo obligatorio (2–4 líneas): qué cambió y por qué. Si cambia el contrato API, mencionarlo.
- Un commit por cambio lógico; si una respuesta toca cosas no relacionadas, separarlas en varios commits.
- Nunca incluir `.env` ni claves; no usar `git add -f` ni `git push --force`.
- Después del commit, hacer `git push` a la rama actual.

Ejemplo:

```
feat(api): agregar límite de longitud al texto de entrada

Se valida que el texto no supere 20.000 caracteres antes de llamar
a la Claude API, para evitar errores por exceso de tokens y costos.
```
## Idioma
- Responde en español. Textos en pantalla en español de Chile, salvo que se indique otro idioma.