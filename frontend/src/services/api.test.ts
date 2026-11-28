import { describe, expect, it, vi } from "vitest";
import { GENERIC_ERROR, NETWORK_ERROR, SERVER_UNAVAILABLE, summarizeText } from "./api";

const request = { text: "hola", max_words: 10 };

function respondWith(body: BodyInit | null, status: number) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status })));
}

describe("summarizeText", () => {
  it("devuelve el resumen cuando la respuesta es correcta", async () => {
    respondWith(JSON.stringify({ summary: "ok" }), 200);
    await expect(summarizeText(request)).resolves.toEqual({ summary: "ok" });
  });

  it("propaga el detalle de error del backend", async () => {
    respondWith(JSON.stringify({ detail: "fallo" }), 422);
    await expect(summarizeText(request)).rejects.toThrow("fallo");
  });

  it("explica que no hay conexión si fetch falla", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(summarizeText(request)).rejects.toThrow(NETWORK_ERROR);
  });

  it("explica que el servidor no está disponible ante un 5xx sin detalle", async () => {
    respondWith(null, 502); // lo que devuelve el proxy de Vite con el backend caído
    await expect(summarizeText(request)).rejects.toThrow(SERVER_UNAVAILABLE);
  });

  it("usa el mensaje genérico ante un 4xx sin detalle legible", async () => {
    respondWith("<html>Not Found</html>", 404);
    await expect(summarizeText(request)).rejects.toThrow(GENERIC_ERROR);
  });
});
