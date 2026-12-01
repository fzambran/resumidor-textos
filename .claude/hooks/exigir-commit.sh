#!/usr/bin/env bash
# Hook Stop: si quedan cambios sin commitear, impide que Claude termine
# y le pide documentarlos en un commit (según CLAUDE.md) y hacer push.
input=$(cat)

# Evita bucles: si ya se bloqueó una vez en esta respuesta, deja terminar
if echo "$input" | grep -q '"stop_hook_active": *true'; then exit 0; fi

cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 0

# Sin cambios pendientes: no hace nada
[ -z "$(git status --porcelain)" ] && exit 0

cat <<'JSON'
{"decision": "block", "reason": "Hay cambios sin commitear. Revisa git status y git diff, agrega solo los archivos relevantes (nunca .env) y haz un commit siguiendo la sección 'Commits' de CLAUDE.md. Si hay cambios lógicos distintos, sepáralos en varios commits. Luego haz git push."}
JSON
