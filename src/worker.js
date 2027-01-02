import { DurableObject } from "cloudflare:workers";

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export class ListenerCounter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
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

  async sendResendEmails(submission) {
    const apiKey = this.env && this.env.RESEND_API_KEY;
    if (!apiKey) return { adminNotified: false, autoReplySent: false };

    const fromAddress = (this.env && this.env.RESEND_FROM) || "Radio AIRE Live <info@radioairelive.com>";
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    };

    let adminNotified = false;
    let autoReplySent = false;

    try {
      const adminRes = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers,
        body: JSON.stringify({
          from: fromAddress,
          to: ["info@radioairelive.com", "alibertisabatino@hotmail.it"],
          reply_to: submission.artistEmail,
          subject: `[Nuovo Brano AI] ${submission.trackTitle} — ${submission.artistName} (${submission.id})`,
          text:
            `Nuova candidatura ricevuta su Radio AIRE Live\n\n` +
            `ID: ${submission.id}\n` +
            `Data (UTC): ${submission.submittedAt}\n` +
            `Artista: ${submission.artistName}\n` +
            `Email: ${submission.artistEmail}\n` +
            `Città/Paese: ${submission.artistCity}\n` +
            `Titolo brano: ${submission.trackTitle}\n` +
            `Lingua: ${submission.trackLanguage}\n` +
            `Piattaforma AI: ${submission.aiTool}\n` +
            `Link audio: ${submission.trackUrl}\n\n` +
            `Liberatoria (${submission.liberatoriaVersion}): ACCETTATA.`
        })
      });
      adminNotified = adminRes.ok;
    } catch (_) {}

    try {
      const replyRes = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers,
        body: JSON.stringify({
          from: fromAddress,
          to: [submission.artistEmail],
          reply_to: "info@radioairelive.com",
          subject: `Conferma ricezione brano "${submission.trackTitle}" — Radio AIRE Live (${submission.id})`,
          text:
            `Ciao ${submission.artistName},\n\n` +
            `confermiamo di aver ricevuto correttamente la candidatura del tuo brano "${submission.trackTitle}" su Radio AIRE Live (ID: ${submission.id}).\n\n` +
            `Riepilogo Liberatoria accettata (${submission.liberatoriaVersion}):\n` +
            `- Licenza gratuita e NON esclusiva per la trasmissione/streaming nel palinsesto e promozione sui canali ufficiali di Radio AIRE Live;\n` +
            `- Nessuna cessione dei diritti d'autore né altri vincoli;\n` +
            `- Puoi richiedere in qualsiasi momento la rimozione del brano scrivendo a info@radioairelive.com.\n\n` +
            `Testo completo: https://radioairelive.com/liberatoria.html\n\n` +
            `Un saluto,\n` +
            `Radio AIRE Live — https://radioairelive.com`
        })
      });
      autoReplySent = replyRes.ok;
    } catch (_) {}

    return { adminNotified, autoReplySent };
  }

  async handleSubmissions(request, url, now) {
    if (request.method === "GET") {
      const expectedToken = (this.env && this.env.ADMIN_TOKEN) || "aire2026";
      const token = url.searchParams.get("token") || "";
      if (token !== expectedToken) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const submissions = (await this.ctx.storage.get("submissions")) || [];
      if (url.searchParams.get("format") === "html") {
        const rows = submissions
          .map(
            (s) => `<tr>
              <td><code>${escapeHtml(s.id)}</code><br><small>${escapeHtml(s.submittedAt)}</small></td>
              <td><strong>${escapeHtml(s.trackTitle)}</strong><br><small>${escapeHtml(s.trackLanguage)} • ${escapeHtml(s.aiTool)}</small></td>
              <td>${escapeHtml(s.artistName)}<br><small>${escapeHtml(s.artistEmail)} • ${escapeHtml(s.artistCity)}</small></td>
              <td><a href="${escapeHtml(s.trackUrl)}" target="_blank" rel="noopener noreferrer">Apri audio</a></td>
              <td>Sì (${escapeHtml(s.liberatoriaVersion)})</td>
            </tr>`
          )
          .join("");
        const html = `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><title>Candidature Brani — Radio AIRE Live</title>
          <style>body{font-family:system-ui,sans-serif;background:#0b1120;color:#e2e8f0;padding:24px;max-width:1100px;margin:auto}
          table{width:100%;border-collapse:collapse;margin-top:16px;background:#111827}
          th,td{padding:12px;border-bottom:1px solid #1f2937;text-align:left;vertical-align:top}
          th{background:#1e293b;color:#38bdf8}a{color:#34d399}code{color:#fbbf24}</style></head>
          <body><h1>Brani ricevuti su Radio AIRE Live (${submissions.length})</h1>
          <table><thead><tr><th>ID / Data UTC</th><th>Brano</th><th>Artista</th><th>Link Audio</th><th>Liberatoria</th></tr></thead>
          <tbody>${rows || "<tr><td colspan='5'>Nessun brano ricevuto finora.</td></tr>"}</tbody></table></body></html>`;
        return new Response(html, {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
        });
      }
      return Response.json(
        { count: submissions.length, submissions },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (request.method === "POST") {
      let body;
      try {
        body = await request.json();
      } catch (_) {
        return Response.json({ ok: false, error: "Richiesta non valida." }, { status: 400 });
      }

      const artistName = String(body.artistName || "").trim().slice(0, 120);
      const artistEmail = String(body.artistEmail || "").trim().slice(0, 160);
      const artistCity = String(body.artistCity || "").trim().slice(0, 120) || "Non specificato";
      const trackLanguage = String(body.trackLanguage || "").trim().slice(0, 80);
      const trackTitle = String(body.trackTitle || "").trim().slice(0, 160);
      const aiTool = String(body.aiTool || "").trim().slice(0, 120);
      const trackUrl = String(body.trackUrl || "").trim().slice(0, 500);
      const consent = Boolean(body.consent);

      if (!artistName || !artistEmail || !trackLanguage || !trackTitle || !aiTool || !trackUrl) {
        return Response.json(
          { ok: false, error: "Compila tutti i campi obbligatori contrassegnati con *." },
          { status: 400 }
        );
      }

      if (!/^https?:\/\/\S+$/i.test(trackUrl)) {
        return Response.json(
          { ok: false, error: "Inserisci un link valido (che inizi con http:// o https://)." },
          { status: 400 }
        );
      }

      if (!consent) {
        return Response.json(
          { ok: false, error: "Devi accettare la liberatoria per poter inviare il brano." },
          { status: 400 }
        );
      }

      const submission = {
        id: `AIRE-${now.toString(36).toUpperCase()}`,
        submittedAt: new Date(now).toISOString(),
        artistName,
        artistEmail,
        artistCity,
        trackLanguage,
        trackTitle,
        aiTool,
        trackUrl,
        consentAccepted: true,
        liberatoriaVersion: "Dicembre 2026"
      };

      const existing = (await this.ctx.storage.get("submissions")) || [];
      existing.unshift(submission);
      await this.ctx.storage.put("submissions", existing.slice(0, 500));

      const emailStatus = await this.sendResendEmails(submission);

      return Response.json(
        {
          ok: true,
          id: submission.id,
          submittedAt: submission.submittedAt,
          liberatoriaVersion: submission.liberatoriaVersion,
          emailStatus
        },
        { status: 201, headers: { "Cache-Control": "no-store" } }
      );
    }

    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const now = Date.now();

    if (url.pathname === "/api/submissions") {
      return this.handleSubmissions(request, url, now);
    }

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
    if (url.pathname === "/api/listeners" || url.pathname === "/api/submissions") {
      const id = env.LISTENER_COUNTER.idFromName("global");
      const stub = env.LISTENER_COUNTER.get(id);
      return stub.fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};
