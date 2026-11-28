import type { SummarizeRequest, SummarizeResponse } from "../types/summary";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

export const NETWORK_ERROR =
  "No se pudo conectar con el servidor. Revisa tu conexión a internet e intenta de nuevo.";
export const SERVER_UNAVAILABLE =
  "El servidor no está disponible en este momento. Intenta de nuevo en unos minutos.";
export const GENERIC_ERROR = "No se pudo generar el resumen.";

export async function summarizeText(request: SummarizeRequest): Promise<SummarizeResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api/summarize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
  } catch {
    // fetch solo falla así sin red o si no hay servidor; el mensaje del navegador
    // ("Failed to fetch") está en inglés y no orienta al usuario.
    throw new Error(NETWORK_ERROR);
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (typeof body?.detail === "string") throw new Error(body.detail);
    // Sin detalle legible: p. ej. el proxy responde 502 vacío si el backend está caído.
    throw new Error(response.status >= 500 ? SERVER_UNAVAILABLE : GENERIC_ERROR);
  }

  return response.json();
}
