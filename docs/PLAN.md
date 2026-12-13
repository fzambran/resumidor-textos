# Plan para replicar el Resumidor de textos desde cero

Este documento resume cómo se construyó el proyecto y en qué orden, para poder rehacerlo desde un repositorio vacío. Cada fase termina en un estado que funciona y se puede commitear. Los detalles de uso diario (comandos, variables, estructura) están en `README.md`, y las reglas para trabajar con Claude Code, en `CLAUDE.md`.

## Qué se construye

Una aplicación web de una sola página. El usuario pega un texto, elige con una barra el largo máximo del resumen (1 a 100 palabras, 10 por defecto) y la app devuelve un resumen en el mismo idioma del texto, listo para copiar.

- **Backend:** Python 3.11+ con FastAPI y dependencias gestionadas con `uv`. Es el único que habla con la API de Claude.
- **Frontend:** React 18 con TypeScript, Vite 8 y Node 22. Los tests usan Vitest con jsdom y Testing Library.
- **Regla de seguridad central:** la credencial de Claude vive solo en el backend. El navegador nunca llama a Claude directamente.

Flujo de una petición:

```
TextInput → useSummarize → services/api.ts → POST /api/summarize
  → api/routes/summarize.py → services/summarizer.py → API de Claude
```

## Requisitos previos

- Python 3.11 o superior y [`uv`](https://docs.astral.sh/uv/).
- Node.js 22 (se recomienda nvm).
- Git y un repositorio remoto donde hacer `push`.
- Una clave de la API de Anthropic, o un perfil creado con `ant auth login`.

---

## Fase 1: estructura inicial del monorepo

1. Crea el repositorio con dos carpetas independientes, `backend/` y `frontend/`.
2. Agrega un `.gitignore` en la raíz que excluya:
   - `.env`
   - `__pycache__/`, `*.pyc`, `.venv/`, `.pytest_cache/`, `.ruff_cache/`
   - `node_modules/`, `dist/`, `*.tsbuildinfo`
   - `.DS_Store`
3. Crea un `.env.example` en la raíz, que sí se versiona:

   ```
   ANTHROPIC_API_KEY=

   # Opcionales
   # CLAUDE_MODEL=claude-opus-5-5
   # SUMMARY_EFFORT=low
   # CORS_ORIGINS=http://localhost:5173
   ```

4. Cópialo a `.env` y escribe la clave. El archivo `.env` nunca se commitea.

## Fase 2: backend con FastAPI

### 2.1 Proyecto y dependencias

`backend/pyproject.toml`:

- **Dependencias:** `fastapi>=0.115`, `uvicorn[standard]>=0.30`, `anthropic>=2.12` y `pydantic-settings>=2.4`.
- **Grupo `dev`:** `pytest>=8`, `httpx>=0.27` (para `TestClient`) y `ruff>=0.6`.
- **Configuración de herramientas:** `[tool.pytest.ini_options] testpaths = ["tests"]` y `[tool.ruff] line-length = 100`.

Con `uv sync` se crea el entorno y `uv.lock`. Versiona ese lock.

### 2.2 Capas

```
backend/app/
├── main.py                 # app, CORS, handler de validación, /api/health
├── config.py               # Settings (pydantic-settings)
├── api/errors.py           # traduce errores de Pydantic a español
├── api/routes/summarize.py # POST /api/summarize: valida y traduce errores a HTTP
├── schemas/summarize.py    # contrato de la API
├── services/summarizer.py  # lógica y llamada a Claude
└── utils/text.py           # limpieza del texto
```

La regla de capas es que las rutas solo validan y traducen errores, mientras que la lógica vive en `services/`.

### 2.3 Configuración (`config.py`)

`Settings(BaseSettings)` usa `env_file=("../.env", ".env")` y `extra="ignore"`. Así lee el `.env` de la raíz cuando se ejecuta desde `backend/`. Define estos campos:

| Campo | Tipo | Por defecto |
|---|---|---|
| `anthropic_api_key` | `SecretStr \| None` | `None` |
| `claude_model` | `str` | `"claude-opus-5-5"` |
| `summary_effort` | `str` | `"low"` |
| `cors_origins` | `list[str]` | `["http://localhost:5173"]` |

`pydantic-settings` **no** exporta el `.env` a `os.environ`. Por eso la clave se pasa de forma explícita al cliente de Anthropic. Si no hay clave, el SDK la busca en el entorno o en el perfil de `ant auth login`.

### 2.4 Contrato (`schemas/summarize.py`)

- **Constantes:** `MAX_TEXT_CHARS = 500_000`, `MIN_WORDS = 1` y `MAX_WORDS = 100`.
- **`SummarizeRequest`:**
  - `text: str = Field(..., min_length=1, max_length=MAX_TEXT_CHARS)`.
  - `max_words: int = Field(10, ge=1, le=100)`.
- **Validador `text_not_blank`:** rechaza los textos que solo tienen espacios lanzando `PydanticCustomError("text_blank", ...)`.
- **`SummarizeResponse`:** `summary: str`.

### 2.5 Llamada a Claude (`services/summarizer.py`)

- **Cliente:** `AsyncAnthropic` se crea de forma diferida, una sola vez, y recibe `api_key` desde `settings`.
- **System prompt:** "Eres un asistente que resume textos. Responde solo con el resumen, en el mismo idioma del texto original, sin introducciones ni comentarios adicionales."
- **Mensaje del usuario:** `Resume el texto en {max_words} palabras como máximo.` seguido del texto limpio dentro de `<texto>…</texto>`.
- **Llamada:** usa `client.beta.messages.stream(...)` con `get_final_message()`. El streaming evita timeouts HTTP con textos largos. Los parámetros son:
  - `model=settings.claude_model` y `max_tokens=64000`.
  - `output_config={"effort": settings.summary_effort}`.
  - `betas=["server-side-fallback-2026-07-01"]` y `fallbacks="default"`.
- **Respuesta:**
  - Si `stop_reason == "refusal"`, lanza `SummarizerError`.
  - Si no, une los bloques de tipo `text` y aplica `strip()`. Si el resultado queda vacío, también lanza `SummarizerError`.

Restricciones de `claude-opus-5-5` que conviene conocer antes de empezar:

- El thinking **no** se puede desactivar: `thinking: disabled` y `budget_tokens` devuelven 400. La profundidad se controla solo con `effort`.
- **No** se puede prellenar el mensaje del asistente (prefill), porque también devuelve 400. El formato se controla con el system prompt.

`utils/text.py → clean_text()` hace cuatro cosas: convierte `\r\n` en `\n`, colapsa espacios y tabulaciones, reduce tres o más saltos de línea a dos y aplica `strip()`.

### 2.6 Errores legibles en español

Todas las respuestas de error llevan `detail` como texto para el usuario, porque el frontend lo muestra tal cual.

| Origen | HTTP | `detail` |
|---|---|---|
| Texto vacío o en blanco | 422 | "Escribe o pega un texto para resumir." |
| Texto demasiado largo | 422 | "El texto es demasiado largo: el máximo es 500.000 caracteres." |
| `max_words` fuera de rango | 422 | "El largo del resumen debe estar entre 1 y 100 palabras." |
| Otra validación | 422 | "La solicitud no es válida." |
| `SummarizerError` | 422 | El mensaje del error |
| `anthropic.RateLimitError` | 429 | "Demasiadas solicitudes. Intenta más tarde." |
| `anthropic.AuthenticationError` | 500 | "Credencial de Claude inválida o ausente." |
| `APIStatusError` / `APIConnectionError` | 502 | "Error al contactar el servicio de resumen." |

- Los errores de validación los traduce `api/errors.py`. Se registra en `main.py` con `app.add_exception_handler(RequestValidationError, ...)` y solo traduce el primer error.
- El orden de los `except` en la ruta importa: `RateLimitError` y `AuthenticationError` son subclases de `APIStatusError`, así que deben capturarse antes.

### 2.7 `main.py`

- Usa `FastAPI(title="Resumidor de textos")` y registra el handler de validación.
- Agrega `CORSMiddleware` con `settings.cors_origins`.
- Incluye el router de `/api` y la ruta `GET /api/health`, que devuelve `{"status": "ok"}`.

### 2.8 Tests del backend

Los tests usan `TestClient` y **nunca** llaman a la API real: hacen `monkeypatch` de `summarizer.summarize`. Casos:

- La salud del servicio y un resumen correcto.
- Un error de negocio, que debe dar 422 con su mensaje.
- Rechazos con su mensaje en español:
  - Texto vacío.
  - Texto con solo espacios.
  - Texto demasiado largo.
  - `max_words` fuera de rango.
  - Solicitud sin el campo `text`.
- Que se acepte un texto con espacios alrededor.
- Un test de `clean_text`.

Para verificar: `uv run pytest` y `uv run ruff check .`.

## Fase 3: frontend con React y Vite

### 3.1 Proyecto

- **`package.json`:**
  - `"type": "module"` y `"engines": { "node": ">=22" }`.
  - Scripts: `dev` (`vite`), `build` (`tsc -b && vite build`), `preview` y `test` (`vitest run`).
  - Dependencias: `react` y `react-dom` 18.
  - Dependencias de desarrollo: `vite` 8, `@vitejs/plugin-react` 6, `typescript` 5, `vitest` 5, `jsdom`, `@testing-library/react`, `@testing-library/dom`, `@testing-library/jest-dom`, `@testing-library/user-event` y los `@types/react*`.
- **Versiones de Vite y Vitest:** se partió con Vite 5 y Vitest 2, y se subió a Vite 8, Vitest 5 y `@vitejs/plugin-react` 6 para corregir vulnerabilidades de desarrollo (entre ellas, una de esbuild que exponía el servidor de desarrollo a otros sitios). Conviene empezar directamente con estas versiones y verificar con `npm audit`.
- **Lock:** versiona `package-lock.json`.
- **`.nvmrc`:** en la raíz, con `22`. Se usa además `engines`, porque `.nvmrc` no admite rangos como `>=22`.
- **`tsconfig.json`:** `strict`, `jsx: react-jsx`, `moduleResolution: bundler`, `noEmit` y `types: ["vite/client"]`.
- **`vite.config.ts`:** importa `defineConfig` desde `vitest/config` y define:
  - `server.port: 5173`.
  - `server.proxy: { "/api": "http://localhost:8000" }`, así el frontend usa rutas relativas y no hay CORS en desarrollo.
  - `test: { environment: "jsdom", setupFiles: ["./src/test/setup.ts"] }`.
- **`index.html`:** `lang="es"`, título "Resumidor" y la hoja normalize.css 8.0.1 desde un CDN.
- **`src/test/setup.ts`:** importa `@testing-library/jest-dom/vitest`. En `afterEach` llama a `cleanup()`, `vi.restoreAllMocks()` y `vi.unstubAllGlobals()`. Sin `globals: true`, Testing Library no limpia el DOM por sí solo.
- **Cuidado con Vitest 5:** si un `beforeEach` devuelve una función, Vitest la ejecuta como limpieza. Escribe los hooks con llaves (`beforeEach(() => { mock.mockReset(); })`), porque la forma corta devuelve el mock y lo ejecuta sin querer.

### 3.2 Estructura

```
frontend/src/
├── main.tsx, App.tsx, index.css
├── pages/SummarizePage.tsx      # única página; mantiene todo el estado
├── components/                  # presentacionales
│   ├── TextInput.tsx            # textarea con forwardRef, foco al montar
│   ├── LengthSlider.tsx         # range 1–100 + "Largo del resumen N palabra(s)"
│   └── SummaryOutput.tsx        # textarea readOnly + overlays de carga y error
├── hooks/
│   ├── useSummarize.ts          # { summary, error, loading, summarize, reset }
│   └── useCopyToClipboard.ts    # status idle | copied | failed (vuelve a idle en 3 s)
├── services/api.ts              # fetch a /api/summarize
├── types/summary.ts             # contrato TS (MIN 1, MAX 100, DEFAULT 10)
└── test/setup.ts
```

`types/summary.ts` y `schemas/summarize.py` se sincronizan **a mano**. Si cambia uno, hay que actualizar el otro.

### 3.3 Cliente HTTP (`services/api.ts`)

- La URL base es `import.meta.env.VITE_API_URL ?? ""`. Queda vacía en desarrollo, donde actúa el proxy.
- Si `fetch` lanza una excepción (sin red o sin servidor), muestra: "No se pudo conectar con el servidor. Revisa tu conexión a internet e intenta de nuevo."
- Si la respuesta no es `ok` y trae `detail` de tipo string, lanza ese mensaje tal cual.
- Si la respuesta no trae `detail`:
  - Con un 5xx (por ejemplo, el 502 vacío del proxy con el backend caído): "El servidor no está disponible en este momento. Intenta de nuevo en unos minutos."
  - Con otro código: "No se pudo generar el resumen."

### 3.4 Reglas de la interfaz (`SummarizePage.tsx`)

- **Pantalla:** título "Resumidor", cuadro de entrada ("Pegar el texto aquí") y una fila con la barra y el botón **Resumir**. Debajo va el cuadro de salida ("Ver resumen aquí") y una fila con **Pegar** a la izquierda y **Borrar** a la derecha.
- **Entrada vacía:** la barra, Resumir y Borrar se deshabilitan. Pegar se deshabilita mientras no haya un resumen visible.
- **Placeholder de salida:** si la entrada se vacía, el cuadro de salida vuelve a mostrar su placeholder (`visibleSummary = hasText ? summary : ""`).
- **Pegar:** copia el resumen al portapapeles y muestra "😄 Copiado" o "😔 Falló" durante 3 segundos, con fondo verde o rojo.
- **Borrar:** limpia la entrada y el resumen, y **devuelve el foco al cuadro de texto**. Sin eso, el foco se perdería porque Borrar se deshabilita mientras está enfocado.
- **Carga o error:** se considera `busy = loading || error !== null`. Un overlay cubre la salida (spinner con "Resumiendo…" o el mensaje de error) y la entrada y los controles se bloquean.
- **Descartar error:** cierra el overlay y limpia el resumen, pero conserva el texto para reintentar y le devuelve el foco. Usa `flushSync(reset)` antes de `focus()`, porque el textarea está deshabilitado hasta que se aplica el cambio de estado.
- **Pegado de textos largos:** después de pegar, el cuadro vuelve arriba (`scrollTop = 0`) para leer desde el principio.
- **Accesibilidad:**
  - `aria-label` en los dos cuadros ("Texto a resumir" y "Resumen del texto").
  - La barra se nombra con `aria-labelledby`, apuntando al texto del largo.
  - El overlay de carga lleva `aria-live="polite"` y el de error, `role="alert"`.

### 3.5 Estilos (`src/index.css`)

Todos los estilos están en este archivo, con variables CSS en `:root`.

- **Tarjeta:** centrada, de hasta 760 px de ancho, con borde gris y radio de 14 px. Los cuadros de texto tienen el placeholder centrado.
- **Botones:**

  | Botón | Fondo | Texto | Borde |
  |---|---|---|---|
  | Resumir | `#336fbd` (hover `#285a9c`) | blanco | sin borde visible |
  | Pegar | celeste `#c2ddfa` (hover `#a8cdf5`) | gris oscuro `#374151` | `#336fbd` |
  | Borrar | rosa `#f4b6c2` (hover `#ee9dad`) | gris oscuro `#374151` | `#c23b3b` |
  | Deshabilitado (los tres) | gris sólido `#e5e7eb` | gris medio `#6b7280` | gris `#d1d5db` |

- **Descartar error:** usa el mismo estilo que Pegar (`button-secondary`), así que también se ve celeste.
- **Botones deshabilitados:** usan **colores sólidos, sin `opacity`**. Con transparencia, el texto se veía "detrás" del botón. El cursor `not-allowed` no basta como señal, porque no existe en pantallas táctiles.
- **Foco visible:** `outline` de 3 px en `#1d4f91`.
- **Pantallas de menos de 560 px:** las filas pasan a columna y los botones ocupan todo el ancho.

### 3.6 Tests del frontend

Los tests van junto a cada archivo (`*.test.ts(x)`). `SummarizePage.test.tsx` hace `vi.mock("../services/api")`, así que nunca llama al backend. Cubre:

- Que los controles se deshabiliten con la entrada vacía.
- Un resumen con el largo elegido.
- Pegar al portapapeles (se lee con `navigator.clipboard.readText()`, porque `userEvent.setup()` instala un portapapeles simulado).
- El regreso al placeholder si se vacía la entrada.
- Borrar, incluido el foco en la entrada.
- El bloqueo durante la carga.
- El error: bloquea la entrada y, al descartarlo, conserva el texto, devuelve el foco y permite reintentar con el mismo texto.

Además, cada componente tiene sus propios tests, al igual que `useCopyToClipboard` (con `vi.useFakeTimers()`) y `api.ts` (con `vi.stubGlobal("fetch", ...)`).

Para verificar: `npm test` y `npm run build`.

## Fase 4: configuración para trabajar con Claude Code

1. **`CLAUDE.md` en la raíz:** describe el proyecto, los comandos, la arquitectura, las reglas de la interfaz, las restricciones del modelo y las convenciones de commits. Además indica que se responde en español y que los textos en pantalla van en español de Chile.
2. **`.claude/settings.json`:**
   - Permite `git status`, `diff`, `log`, `add`, `commit` y `push`.
   - Bloquea `git push --force` y `-f`, `git add .env` y `git add -f` o `--force`.
   - Registra un hook `Stop`.
3. **`.claude/hooks/exigir-commit.sh`:** debe ser ejecutable (`chmod +x`). Si `git status --porcelain` muestra cambios, responde `{"decision": "block", "reason": "..."}` para que Claude los commitee y haga `push` antes de terminar. Si `stop_hook_active` ya vale `true`, deja terminar, para evitar bucles.
4. **Convención de commits:** Conventional Commits en español, con el formato `tipo(alcance): resumen` en imperativo y un cuerpo obligatorio de 2 a 4 líneas. Se hace un commit por cambio lógico, seguido de `git push`.

## Fase 5: documentación

- **`README.md`:** cubre funcionalidades, arquitectura, contrato de la API, requisitos, configuración, puesta en marcha, tests, build de producción y estructura.
- **Este `docs/PLAN.md`.**

## Puesta en marcha y verificación final

Usa dos terminales.

```bash
# Terminal 1: backend
cd backend
uv run uvicorn app.main:app --reload --port 8000

# Terminal 2: frontend
cd frontend
npm install
npm run dev
```

`uv run` sincroniza las dependencias solo, así que `uv sync` es opcional. `npm install` solo vuelve a hacer falta si cambian `package.json` o el lock. Para detener cada servidor, presiona `Ctrl + C` en su terminal.

Revisa esto en http://localhost:5173:

1. Con la página vacía, Resumir, Pegar y Borrar se ven grises y la barra está deshabilitada.
2. Al escribir o pegar un texto, Resumir se pone azul y Borrar rosa.
3. Al resumir, aparece el overlay "Resumiendo…" y luego el resumen. Pegar se pone celeste y copia el resumen.
4. Al hacer clic en Borrar, todo vuelve a gris y el cursor queda en el cuadro de texto.
5. Con el backend detenido, aparece un mensaje claro en español. Al descartarlo, el texto se conserva y recupera el foco.

## Fase 6: despliegue en GitHub Pages y Render

Los dos despliegues salen del mismo repositorio; no hace falta clonarlo ni separarlo.

1. **`vite.config.ts`:** `base: process.env.BASE_PATH ?? "/"`. GitHub Pages sirve la app en `/<repo>/`; sin esto, la página carga en blanco. El valor por defecto `/` mantiene `npm run dev` en `localhost:5173`.
2. **`.github/workflows/deploy-frontend.yml`:** se ejecuta con `push` a `main` que toque `frontend/**` (o a mano con `workflow_dispatch`). Pasos:
   - `actions/checkout@v7` y `actions/setup-node@v7` con `node-version-file: .nvmrc` y caché de npm.
   - Falla con un mensaje claro si falta la variable de repo `VITE_API_URL`.
   - `npm ci`, `npm test` y `npm run build` con `VITE_API_URL` y `BASE_PATH=/${{ github.event.repository.name }}/`.
   - `actions/upload-pages-artifact@v5` con `frontend/dist` y `actions/deploy-pages@v5`, con permisos `pages: write` e `id-token: write`.
3. **`render.yaml` (Blueprint) en la raíz:** un servicio `web` de runtime `python` con:
   - `rootDir: backend`, para que solo se redespliegue cuando cambia el backend.
   - `buildCommand: pip install uv && uv sync --frozen --no-dev`.
   - `startCommand: .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port $PORT`, que usa el entorno creado en el build sin depender de `uv` al arrancar.
   - `healthCheckPath: /api/health`.
   - Variables: `PYTHON_VERSION` `3.12`, `ANTHROPIC_API_KEY` con `sync: false` (secreta, se ingresa en el panel) y `CORS_ORIGINS` `["https://<usuario>.github.io"]`, solo el dominio.
4. **Pasos manuales:** crear el Blueprint en Render, crear la variable `VITE_API_URL` en GitHub, elegir *Source: GitHub Actions* en *Settings → Pages* y fijar un límite de gasto en la consola de Anthropic.

Cosas a tener en cuenta:

- **Costo:** el backend queda público y CORS no impide llamadas directas. El límite de gasto es lo mínimo; conviene considerar un límite de peticiones por IP y un modelo más barato.
- **Plan gratuito de Render:** el servicio se duerme tras unos 15 minutos sin uso y la primera petición tarda en despertarlo.
- **Claves:** usa una clave de API distinta en local y en Render, para separar el gasto y poder revocar la de producción sin afectar el desarrollo.
- **Publicación automática:** como cada commit termina en `push` a `main`, todo cambio se publica. Para probar sin publicar, trabaja en una rama.

Para otro hosting, basta con `VITE_API_URL=... npm run build`, servir `frontend/dist/` y ejecutar el backend sin `--reload`, agregando el dominio del frontend a `CORS_ORIGINS`.

## Orden de commits sugerido

Este orden sigue la historia real del proyecto:

1. Estructura inicial del monorepo (backend y frontend). La primera versión tenía un campo `length` con los valores corto, medio y largo.
2. Resumen por número de palabras: `length` se reemplaza por `max_words` (1 a 100) y se arma la interfaz con barra, overlay y botones Pegar y Borrar.
3. Pasar `ANTHROPIC_API_KEY` del `.env` al cliente, porque sin eso cada llamada fallaba con 500. Luego fijar `anthropic>=2.12`, la versión probada con `output_config` y `fallbacks`.
4. Tests de los componentes del frontend y actualización a Vite 8 y Vitest 5.
5. "Descartar error" que conserva el texto y devuelve el foco.
6. Mensajes de error claros en español y rechazo de textos con solo espacios.
7. `chore(config)`: hook `Stop` para exigir commits documentados.
8. `docs`: idioma de respuesta y de los textos en pantalla en `CLAUDE.md`.
9. `chore(config)`: fijar Node 22 con `.nvmrc` y `engines`.
10. `docs`: README del proyecto.
11. `style(ui)`: colores sólidos y texto legible en los botones.
12. `style(ui)`: botones deshabilitados en gris sólido.
13. `fix(ui)`: devolver el foco al cuadro de texto al pulsar Borrar.
14. `docs`: este plan de replicación.
15. `docs`: enlace al plan desde el README.
16. `docs`: completar el plan y actualizar el README y `CLAUDE.md` con los cambios de la UI.
17. `chore(config)`: preparar el despliegue en GitHub Pages y Render.

Los commits 1 a 6 son anteriores al hook `Stop` y no siguen Conventional Commits. Desde el 7 en adelante, sí.
