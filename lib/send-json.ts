interface Sent {
  /** Message for the user, or null once the change is saved */
  error: string | null;
  data:  Record<string, unknown>;
}

/** Sends a change from the browser to the API. Never throws. */
export async function sendJson(url: string, method: "POST" | "PUT" | "PATCH" | "DELETE", body?: unknown): Promise<Sent> {
  try {
    const res  = await fetch(url, { method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    const data = await res.json().catch(() => ({}));
    return { error: res.ok ? null : String(data?.error ?? "Erreur du serveur, réessayez."), data: data ?? {} };
  } catch {
    return { error: "Erreur réseau : vérifiez la liste avant de recommencer.", data: {} };
  }
}
