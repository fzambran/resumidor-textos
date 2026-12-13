# Resumidor de textos

Aplicación web para resumir textos con la API de Claude. Pegas un texto, eliges el largo del resumen (de 1 a 100 palabras) y la app devuelve un resumen en el mismo idioma del original, listo para copiar.

¿Quieres construirlo desde cero? Sigue el [plan de replicación](docs/PLAN.md), que explica paso a paso cómo se armó el proyecto.

## Funcionalidades

- Resumen con un largo máximo elegido con una barra (1–100 palabras, 10 por defecto).
- Botón **Pegar** que copia el resumen al portapapeles.
- Botón **Borrar** que limpia el texto y el resumen, y deja el cursor en el cuadro de texto.
- Los botones que no se pueden usar (por ejemplo, con el cuadro de texto vacío) se ven en gris y toman su color cuando se habilitan.
- Mensajes de error claros en español (sin conexión, servidor caído, texto vacío o demasiado largo, etc.). Al descartar un error se conserva el texto para reintentar y el cursor vuelve al cuadro de texto.
- La clave de la API de Claude vive solo en el servidor: el navegador nunca habla directamente con Claude.

## Arquitectura

Monorepo con dos partes independientes:

| Parte | Tecnología | Carpeta |
|---|---|---|
| Frontend | React 18 + TypeScript + Vite | `frontend/` |
| Backend | Python + FastAPI, dependencias con [`uv`](https://docs.astral.sh/uv/) | `backend/` |

Flujo de una petición:

```
Navegador (React)                 Backend (FastAPI)                      Claude
TextInput → useSummarize → api.ts ──POST /api/summarize──► ruta ──► summarizer.py ──► API de Claude
                    ▲                                                     │
                    └──────────────── { "summary": "..." } ◄──────────────┘
```

- En desarrollo, el servidor de Vite (`:5173`) redirige `/api` al backend (`:8000`), así que el frontend usa rutas relativas.
- El backend valida la petición con Pydantic, llama a Claude con streaming y traduce los errores a respuestas HTTP con un mensaje legible (`detail`).

### Contrato de la API

`POST /api/summarize`

```json
// Petición
{ "text": "Texto a resumir…", "max_words": 10 }

// Respuesta 200
{ "summary": "Resumen del texto." }

// Respuesta de error (422, 429, 500, 502)
{ "detail": "Mensaje legible para el usuario." }
```

| Campo | Regla |
|---|---|
| `text` | Obligatorio, no puede estar en blanco, máximo 500.000 caracteres |
| `max_words` | Entero entre 1 y 100 (por defecto 10) |

El contrato está definido en `backend/app/schemas/summarize.py` y `frontend/src/types/summary.ts`; si cambias uno, actualiza el otro.

`GET /api/health` responde `{ "status": "ok" }`.

## Requisitos

- **Python 3.11+** y **uv**.
- **Node.js 22** (el repositorio incluye `.nvmrc`; con nvm basta `nvm use`).
- Una **clave de la API de Anthropic** ([console.anthropic.com](https://console.anthropic.com) → API Keys).

## Configuración

1. Copia el archivo de ejemplo en la raíz del repositorio:

   ```bash
   cp .env.example .env
   ```

2. Escribe tu clave en `.env` (este archivo no se versiona):

   ```
   ANTHROPIC_API_KEY=sk-ant-...
   ```

Variables disponibles:

| Variable | Dónde | Por defecto | Descripción |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | backend | — | Clave de la API de Claude (obligatoria, salvo que uses un perfil de `ant auth login`) |
| `CLAUDE_MODEL` | backend | `claude-opus-5-5` | Modelo que genera los resúmenes |
| `SUMMARY_EFFORT` | backend | `low` | Profundidad del razonamiento: `low`, `medium`, `high`, `xhigh`, `max` |
| `CORS_ORIGINS` | backend | `["http://localhost:5173"]` | Orígenes permitidos para llamar a la API (lista en formato JSON) |
| `VITE_API_URL` | frontend (build) | vacío | URL del backend en producción; en desarrollo se usa el proxy de Vite |
| `BASE_PATH` | frontend (build) | `/` | Ruta pública de la app; el workflow de GitHub Pages la fija en `/<repo>/` |

## Puesta en marcha (desarrollo)

Usa dos terminales.

**Backend** (http://localhost:8000):

```bash
cd backend
uv sync                                            # opcional: uv run también sincroniza
uv run uvicorn app.main:app --reload --port 8000
```

**Frontend** (http://localhost:5173):

```bash
cd frontend
nvm use        # opcional, si usas nvm
npm install    # solo la primera vez o si cambian package.json o package-lock.json
npm run dev
```

Abre http://localhost:5173 en el navegador.

Para detener cada servidor, presiona `Ctrl + C` en su terminal. Si cerraste la terminal y el puerto quedó ocupado, busca el proceso con `lsof -i :8000` (o `:5173`) y termínalo con `kill <PID>`.

## Tests y calidad

Los tests nunca llaman a la API real de Claude.

```bash
# Backend (desde backend/)
uv run pytest        # tests
uv run ruff check .  # lint

# Frontend (desde frontend/)
npm test             # Vitest + jsdom + Testing Library
npm run build        # comprobación de tipos (tsc) + build de producción
```

## Despliegue

El repositorio está preparado para publicar el frontend en **GitHub Pages** y el backend en **Render**, ambos desde este mismo repo y de forma automática al hacer `push` a `main`.

| Parte | Archivo | Se redespliega cuando cambia |
|---|---|---|
| Frontend | `.github/workflows/deploy-frontend.yml` | `frontend/**` o el workflow |
| Backend | `render.yaml` | `backend/**` |

**Configuración inicial (una sola vez):**

1. **Render:** Dashboard → *New* → *Blueprint* → elige este repositorio. Render lee `render.yaml` y pide el valor de `ANTHROPIC_API_KEY`. Anota la URL del servicio (por ejemplo, `https://resumidor-backend.onrender.com`).
2. **GitHub:** en *Settings → Secrets and variables → Actions → Variables*, crea la variable `VITE_API_URL` con la URL de Render.
3. **GitHub Pages:** en *Settings → Pages*, elige *Source: GitHub Actions*. Luego ejecuta el workflow desde la pestaña *Actions* (*Run workflow*) o haz un cambio en `frontend/`.
4. **Anthropic:** fija un límite de gasto mensual en la consola. El backend queda público y CORS no impide llamadas directas, como las de `curl`.

La app queda en `https://<usuario>.github.io/resumidor-textos/`. Si el usuario o el nombre del repo cambian, actualiza `CORS_ORIGINS` en `render.yaml` (va solo el dominio, sin la ruta).

En el plan gratuito, Render duerme el servicio tras unos 15 minutos sin uso. La primera petición después de eso puede tardar alrededor de un minuto.

**Otro hosting:** `BASE_PATH` (por defecto `/`) fija la ruta pública de la app y `VITE_API_URL`, la URL del backend:

```bash
cd frontend
VITE_API_URL=https://tu-backend.example.com npm run build   # genera frontend/dist/
```

Sirve `frontend/dist/` como sitio estático y ejecuta el backend sin `--reload`, por ejemplo `uv run uvicorn app.main:app --host 0.0.0.0 --port 8000`. Agrega el dominio del frontend a `CORS_ORIGINS`.

## Estructura del proyecto

```
resumidor-textos/
├── .env.example              # plantilla de configuración
├── .nvmrc                    # versión de Node (22)
├── CLAUDE.md                 # guía para trabajar con Claude Code
├── .claude/                  # permisos y hook que exige commits documentados
├── .github/workflows/        # despliegue del frontend en GitHub Pages
├── render.yaml               # despliegue del backend en Render
├── docs/PLAN.md              # plan para replicar el proyecto desde cero
├── backend/
│   ├── app/
│   │   ├── main.py           # app FastAPI, CORS y /api/health
│   │   ├── config.py         # configuración leída del .env
│   │   ├── api/
│   │   │   ├── errors.py     # mensajes de error de validación
│   │   │   └── routes/summarize.py   # POST /api/summarize
│   │   ├── schemas/summarize.py      # contrato de la API (Pydantic)
│   │   ├── services/summarizer.py    # llamada a Claude
│   │   └── utils/text.py     # limpieza del texto
│   └── tests/
└── frontend/
    └── src/
        ├── pages/SummarizePage.tsx   # página única; mantiene el estado
        ├── components/       # TextInput, LengthSlider, SummaryOutput
        ├── hooks/            # useSummarize, useCopyToClipboard
        ├── services/api.ts   # llamada al backend
        ├── types/summary.ts  # contrato de la API (TypeScript)
        └── index.css         # estilos
```

## Contribuir

Los commits siguen [Conventional Commits](https://www.conventionalcommits.org/es/) en español, por ejemplo:

```
feat(api): agregar límite de longitud al texto de entrada
```

Las convenciones completas están en `CLAUDE.md`.
