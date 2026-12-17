import { DurableObject } from "cloudflare:workers";

export class ListenerCounter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sessions = new Map();
  }

  prune(now) {
    for (const [id, info] of this.sessions.entries()) {
      if (now - info.lastSeen > 150000) {
        this.sessions.delete(id);
      }
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const now = Date.now();
    this.prune(now);

    if (request.method === "POST") {
      const id = (url.searchParams.get("id") || "").slice(0, 64);
      const playing = url.searchParams.get("playing") === "1";
      const leave = url.searchParams.get("leave") === "1";

      if (id) {
        if (leave) {
          this.sessions.delete(id);
        } else {
          this.sessions.set(id, { lastSeen: now, playing });
        }
      }
    }

    let listening = 0;
    for (const info of this.sessions.values()) {
      if (info.playing) listening += 1;
    }

    return Response.json(
      { listening, online: this.sessions.size },
      { headers: { "Cache-Control": "no-store" } }
    );
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/listeners") {
      const id = env.LISTENER_COUNTER.idFromName("global");
      const stub = env.LISTENER_COUNTER.get(id);
      return stub.fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};
