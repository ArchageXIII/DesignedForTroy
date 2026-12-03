export class CreatorError extends Error {
  constructor(code, message, exitCode = 1, details = null) { super(message); this.code = code; this.exitCode = exitCode; this.details = details; }
}
export class CreatorClient {
  constructor(environment, credential = null) { this.environment = environment; this.credential = credential; }
  async request(route, { method = "GET", body, timeout = 30000 } = {}) {
    if (!route.startsWith("/") || route.startsWith("//")) throw new CreatorError("usage", "Invalid API route.", 2);
    let response;
    try {
      response = await fetch(this.environment.base + route, { method, redirect: "error", signal: AbortSignal.timeout(timeout),
        headers: { Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...(this.credential ? { Authorization: `Bearer ${this.credential.token}` } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    } catch { throw new CreatorError("unavailable", "The request did not complete. Inspect operation status before retrying.", 1); }
    let result;
    try {
      const reader = response.body.getReader(); const chunks = []; let bytes = 0;
      while (true) { const chunk = await reader.read(); if (chunk.done) break; bytes += chunk.value.length;
        if (bytes > 2 * 1024 * 1024) { await reader.cancel(); throw new Error(); } chunks.push(chunk.value); }
      result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch { throw new CreatorError("invalid_response", "The API returned an unreadable response."); }
    if (result.apiVersion !== "v1") throw new CreatorError("invalid_response", "The API version is not supported.");
    if (!response.ok) {
      const code = typeof result.error?.code === "string" ? result.error.code : "unavailable";
      const message = typeof result.error?.message === "string" ? result.error.message.slice(0, 2000) : "The operation could not be completed.";
      const reason = result.error?.reason;
      const details = ["ai_admin_shutdown", "ai_control_unavailable", "voice_local_unavailable", "planner_refusal"].includes(reason) ? { reason } : null;
      throw new CreatorError(code, message, code === "unauthenticated" ? 3 : code === "permission-denied" ? 4 : 1, details);
    }
    return result.data;
  }
  async identity() {
    const me = await this.request("/me");
    if (this.credential && (me.uid !== this.credential.uid || me.sessionId !== this.credential.sessionId)) throw new CreatorError("account_changed", "The terminal account changed. Run auth login.", 3);
    return me;
  }
}
