import { DurableObject } from "cloudflare:workers";

export class ListenerCounter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.sessions = new Map();
    this.stats = {
      totalPlays: 0,
      todayPlays: 0,
      todayDate: new Date().toISOString().slice(0, 10),
      peakListeners: 0,
      lastPlayAt: null
    };
    this.ctx.blockConcurrencyWhile(async () => {
      const saved = await this.ctx.storage.get("stats");
      if (saved) this.stats = { ...this.stats, ...saved };
    });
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
    const todayStr = new Date(now).toISOString().slice(0, 10);
    this.prune(now);

    if (this.stats.todayDate !== todayStr) {
      this.stats.todayDate = todayStr;
      this.stats.todayPlays = 0;
      await this.ctx.storage.put("stats", this.stats);
    }

    let statsChanged = false;

    if (request.method === "POST") {
      const id = (url.searchParams.get("id") || "").slice(0, 64);
      const playing = url.searchParams.get("playing") === "1";
      const leave = url.searchParams.get("leave") === "1";

      if (id) {
        if (leave) {
          this.sessions.delete(id);
        } else {
          const prev = this.sessions.get(id);
          let countedPlay = prev ? Boolean(prev.countedPlay) : false;
          if (playing && !countedPlay) {
            countedPlay = true;
            this.stats.totalPlays += 1;
            this.stats.todayPlays += 1;
            this.stats.lastPlayAt = new Date(now).toISOString();
            statsChanged = true;
          }
          this.sessions.set(id, { lastSeen: now, playing, countedPlay });
        }
      }
    }

    let listening = 0;
    for (const info of this.sessions.values()) {
      if (info.playing) listening += 1;
    }

    if (listening > this.stats.peakListeners) {
      this.stats.peakListeners = listening;
      statsChanged = true;
    }

    if (statsChanged) {
      await this.ctx.storage.put("stats", this.stats);
    }

    return Response.json(
      {
        listening,
        online: this.sessions.size,
        todayPlays: this.stats.todayPlays,
        totalPlays: this.stats.totalPlays,
        peakListeners: this.stats.peakListeners,
        lastPlayAt: this.stats.lastPlayAt
      },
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
