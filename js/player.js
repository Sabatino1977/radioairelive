(() => {
  const playlist = Array.isArray(window.RADIO_PLAYLIST) ? window.RADIO_PLAYLIST : [];

  const deckA = document.getElementById("radio-audio");
  const deckB = document.createElement("audio");
  deckB.preload = "metadata";

  const playBtn = document.getElementById("play-btn");
  const heroPlayTrigger = document.getElementById("hero-play-trigger");
  const heroPlayLabel = document.getElementById("hero-play-label");
  const iconPlay = document.getElementById("icon-play");
  const iconPause = document.getElementById("icon-pause");
  const equalizer = document.getElementById("equalizer");
  const statusText = document.getElementById("player-status-text");
  const trackTitleEl = document.getElementById("track-title");
  const trackArtistEl = document.getElementById("track-artist");
  const trackTagEl = document.getElementById("track-tag");
  const upNextEl = document.getElementById("up-next-title");
  const queuePreviewEl = document.getElementById("queue-preview");
  const playlistGridEl = document.getElementById("playlist-grid");
  const progressFill = document.getElementById("progress-fill");
  const currentTimeEl = document.getElementById("current-time");
  const totalTimeEl = document.getElementById("total-time");
  const volumeSlider = document.getElementById("volume-slider");
  const muteBtn = document.getElementById("mute-btn");
  const noticeEl = document.getElementById("player-notice");
  const listenersCountEl = document.getElementById("listeners-count");

  const SONG_FADE_SEC = 3.5;
  const JINGLE_FADE_SEC = 0.8;

  let activeDeck = deckA;
  let idleDeck = deckB;
  let activeGain = 1;
  let idleGain = 0;

  let isPlaying = false;
  let isCrossfading = false;
  let fadeTimer = null;
  let currentIndex = -1;
  let masterVolume = Number(volumeSlider.value || 0.85);
  let isMuted = false;

  const totalPlaylistSeconds = playlist.reduce((sum, track) => sum + (track.duration || 180), 0);

  function effectiveVolume(gain) {
    return isMuted ? 0 : Math.min(1, Math.max(0, gain * masterVolume));
  }

  function applyVolumes() {
    activeDeck.volume = effectiveVolume(activeGain);
    idleDeck.volume = effectiveVolume(idleGain);
  }

  function formatTime(seconds) {
    const safe = Math.max(0, Math.floor(seconds || 0));
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }

  function getCrossfadeSeconds(fromTrack, toTrack) {
    if (
      (fromTrack && (fromTrack.tag === "Jingle" || fromTrack.tag === "Spot")) ||
      (toTrack && (toTrack.tag === "Jingle" || toTrack.tag === "Spot"))
    ) {
      return JINGLE_FADE_SEC;
    }
    return SONG_FADE_SEC;
  }

  /**
   * Calcola quale brano e quale secondo esatto sono "in onda" in questo istante UTC.
   */
  function getSyncedPosition() {
    if (!playlist.length || totalPlaylistSeconds <= 0) {
      return { index: 0, offset: 0 };
    }
    const nowSeconds = Math.floor(Date.now() / 1000);
    let cursor = nowSeconds % totalPlaylistSeconds;

    for (let i = 0; i < playlist.length; i += 1) {
      const dur = playlist[i].duration || 180;
      if (cursor < dur) {
        return { index: i, offset: cursor };
      }
      cursor -= dur;
    }
    return { index: 0, offset: 0 };
  }

  function renderPlaylistGrid(activeIndex) {
    if (!playlistGridEl || !playlist.length) return;
    playlistGridEl.innerHTML = playlist
      .filter((t) => t.tag !== "Jingle" && t.tag !== "Spot")
      .map((t) => {
        const realIdx = playlist.indexOf(t);
        const activeClass = realIdx === activeIndex ? " is-active" : "";
        return `
          <div class="playlist-pill${activeClass}">
            <div style="min-width:0">
              <div class="playlist-pill-title">${t.title}</div>
              <div class="playlist-pill-meta">${t.tag || "AI Music"}</div>
            </div>
            <span class="playlist-pill-dur">${formatTime(t.duration)}</span>
          </div>
        `;
      })
      .join("");
  }

  function updateTrackMetadata(index) {
    if (!playlist.length) return;
    const track = playlist[index];
    const nextTrack = playlist[(index + 1) % playlist.length];

    trackTitleEl.textContent = track.title;
    trackArtistEl.textContent = track.artist;
    trackTagEl.textContent = track.tag || "AI Music";
    upNextEl.textContent = `${nextTrack.title} (${nextTrack.tag || "AI"})`;

    if (queuePreviewEl) {
      const upcoming = [1, 2].map((offset) => playlist[(index + offset) % playlist.length]);
      queuePreviewEl.innerHTML = upcoming
        .map((t, i) => `
          <div class="queue-item">
            <strong>+${i + 1} • ${t.title}</strong>
            <span>${formatTime(t.duration)}</span>
          </div>
        `)
        .join("");
    }

    renderPlaylistGrid(index);
  }

  function setPlayingUI(playing) {
    isPlaying = playing;
    iconPlay.hidden = playing;
    iconPause.hidden = !playing;
    equalizer.classList.toggle("is-playing", playing);
    statusText.textContent = playing ? "IN ONDA ORA" : "IN PAUSA";
    if (heroPlayLabel) {
      heroPlayLabel.textContent = playing ? "Metti in Pausa" : "Ascolta Ora";
    }
  }

  function cancelFade() {
    if (fadeTimer) {
      window.clearInterval(fadeTimer);
      fadeTimer = null;
    }
    isCrossfading = false;
  }

  function crossfadeToNext() {
    if (isCrossfading || !isPlaying || !playlist.length) return;

    const nextIndex = (currentIndex + 1) % playlist.length;
    const currentTrack = playlist[currentIndex];
    const nextTrack = playlist[nextIndex];
    const fadeSec = getCrossfadeSeconds(currentTrack, nextTrack);

    isCrossfading = true;
    const outgoing = activeDeck;
    const incoming = idleDeck;

    incoming.src = encodeURI(nextTrack.src);
    incoming.volume = 0;

    const startFade = () => {
      if (!isPlaying) {
        isCrossfading = false;
        return;
      }

      incoming.play().catch(() => {
        isCrossfading = false;
      });

      currentIndex = nextIndex;
      updateTrackMetadata(currentIndex);

      const startedAt = performance.now();
      const fadeMs = fadeSec * 1000;

      fadeTimer = window.setInterval(() => {
        if (!isPlaying) {
          cancelFade();
          return;
        }
        const t = Math.min(1, (performance.now() - startedAt) / fadeMs);
        activeGain = 1 - t;
        idleGain = t;
        outgoing.volume = effectiveVolume(activeGain);
        incoming.volume = effectiveVolume(idleGain);

        if (t >= 1) {
          window.clearInterval(fadeTimer);
          fadeTimer = null;

          outgoing.pause();
          outgoing.currentTime = 0;

          activeDeck = incoming;
          idleDeck = outgoing;
          activeGain = 1;
          idleGain = 0;
          applyVolumes();
          isCrossfading = false;
        }
      }, 40);
    };

    incoming.addEventListener("canplay", startFade, { once: true });
    incoming.load();
  }

  function syncProgressUI() {
    if (!playlist.length) return;

    if (!isPlaying) {
      const synced = getSyncedPosition();
      if (synced.index !== currentIndex) {
        currentIndex = synced.index;
        updateTrackMetadata(currentIndex);
      }
      const track = playlist[currentIndex];
      const duration = track.duration || 180;
      const pct = Math.min(100, Math.max(0, (synced.offset / duration) * 100));
      progressFill.style.width = `${pct}%`;
      currentTimeEl.textContent = formatTime(synced.offset);
      totalTimeEl.textContent = formatTime(duration);
      return;
    }

    const track = playlist[currentIndex];
    const duration = Number.isFinite(activeDeck.duration) && activeDeck.duration > 0
      ? activeDeck.duration
      : (track.duration || 180);
    const elapsed = Number.isFinite(activeDeck.currentTime) ? activeDeck.currentTime : 0;

    const pct = Math.min(100, Math.max(0, (elapsed / duration) * 100));
    progressFill.style.width = `${pct}%`;
    currentTimeEl.textContent = formatTime(elapsed);
    totalTimeEl.textContent = formatTime(duration);

    if (!isCrossfading && duration > 3) {
      const nextTrack = playlist[(currentIndex + 1) % playlist.length];
      const fadeSec = getCrossfadeSeconds(track, nextTrack);
      const remaining = duration - elapsed;
      if (remaining <= fadeSec && remaining > 0.15) {
        crossfadeToNext();
      }
    }
  }

  let pendingStartHandler = null;

  function loadAndPlayOnActiveDeck(index, offsetSeconds) {
    const track = playlist[index];
    if (!track) return;

    noticeEl.hidden = true;
    cancelFade();
    idleDeck.pause();
    activeGain = 1;
    idleGain = 0;
    applyVolumes();

    if (pendingStartHandler) {
      activeDeck.removeEventListener("canplay", pendingStartHandler);
      pendingStartHandler = null;
    }

    activeDeck.src = encodeURI(track.src);

    pendingStartHandler = () => {
      pendingStartHandler = null;
      if (offsetSeconds > 1) {
        const maxDur = Number.isFinite(activeDeck.duration) && activeDeck.duration > 2
          ? activeDeck.duration - 1
          : track.duration - 1;
        const safeOffset = Math.min(offsetSeconds, Math.max(0, maxDur));
        if (safeOffset > 1) {
          activeDeck.currentTime = safeOffset;
        }
      }
      activeDeck.play().catch(() => {
        setPlayingUI(false);
      });
    };

    activeDeck.addEventListener("canplay", pendingStartHandler, { once: true });
    activeDeck.load();
  }

  function startRadio() {
    if (!playlist.length) return;
    const synced = getSyncedPosition();
    currentIndex = synced.index;
    const track = playlist[currentIndex];
    const startOffset = track && track.tag === "Jingle" ? 0 : synced.offset;
    updateTrackMetadata(currentIndex);
    setPlayingUI(true);
    loadAndPlayOnActiveDeck(synced.index, startOffset);
    sendListenerHeartbeat();
  }

  function pauseRadio() {
    cancelFade();
    deckA.pause();
    deckB.pause();
    setPlayingUI(false);
    sendListenerHeartbeat();
  }

  function toggleRadio() {
    if (isPlaying) {
      pauseRadio();
    } else {
      startRadio();
    }
  }

  let bulletinFadeTimer = null;
  window.RADIO_CONTROLLER = {
    isPlaying: () => isPlaying,
    fadeOut: (durationMs, onDone) => {
      if (!isPlaying) {
        if (onDone) onDone();
        return;
      }
      if (bulletinFadeTimer) clearInterval(bulletinFadeTimer);
      cancelFade();
      const startActive = activeGain;
      const startIdle = idleGain;
      const steps = 20;
      const stepTime = Math.max(30, Math.floor(durationMs / steps));
      let step = 0;
      bulletinFadeTimer = setInterval(() => {
        step += 1;
        const ratio = Math.max(0, 1 - step / steps);
        activeGain = startActive * ratio;
        idleGain = startIdle * ratio;
        applyVolumes();
        if (step >= steps) {
          clearInterval(bulletinFadeTimer);
          bulletinFadeTimer = null;
          if (onDone) onDone();
        }
      }, stepTime);
    },
    pauseForBulletin: () => {
      if (bulletinFadeTimer) {
        clearInterval(bulletinFadeTimer);
        bulletinFadeTimer = null;
      }
      pauseRadio();
      activeGain = 1;
      idleGain = 0;
      applyVolumes();
    },
    resumeFromBulletin: () => {
      activeGain = 1;
      idleGain = 0;
      applyVolumes();
      if (!isPlaying) startRadio();
    }
  };

  [deckA, deckB].forEach((deck) => {
    deck.addEventListener("ended", () => {
      if (!isPlaying || deck !== activeDeck || isCrossfading) return;
      const nextIndex = (currentIndex + 1) % playlist.length;
      currentIndex = nextIndex;
      updateTrackMetadata(currentIndex);
      loadAndPlayOnActiveDeck(nextIndex, 0);
    });

    deck.addEventListener("error", () => {
      if (deck !== activeDeck) return;
      setPlayingUI(false);
      noticeEl.textContent = "File audio non trovato nella cartella audio/. Carica i tuoi MP3 in audio/ su Hostinger per avviare la riproduzione.";
      noticeEl.hidden = false;
    });
  });

  playBtn.addEventListener("click", toggleRadio);
  if (heroPlayTrigger) {
    heroPlayTrigger.addEventListener("click", toggleRadio);
  }

  applyVolumes();
  volumeSlider.addEventListener("input", (e) => {
    masterVolume = Number(e.target.value);
    isMuted = masterVolume === 0;
    applyVolumes();
  });

  muteBtn.addEventListener("click", () => {
    isMuted = !isMuted;
    volumeSlider.value = isMuted ? 0 : (masterVolume || 0.85);
    applyVolumes();
  });

  // Inizializza stato visivo sincronizzato all'apertura pagina
  const initial = getSyncedPosition();
  currentIndex = initial.index;
  updateTrackMetadata(currentIndex);
  syncProgressUI();
  window.setInterval(syncProgressUI, 250);

  // Contatore ascoltatori live (Cloudflare Durable Object /api/listeners)
  const sessionId = (window.crypto && window.crypto.randomUUID)
    ? window.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  let lastHeartbeatAt = 0;
  function sendListenerHeartbeat() {
    if (!listenersCountEl) return;
    lastHeartbeatAt = Date.now();
    const url = `/api/listeners?id=${encodeURIComponent(sessionId)}&playing=${isPlaying ? "1" : "0"}`;
    window.fetch(url, { method: "POST" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.listening === "number") {
          listenersCountEl.textContent = String(data.listening);
        }
      })
      .catch(() => {});
  }

  [deckA, deckB].forEach((deck) => {
    deck.addEventListener("timeupdate", () => {
      if (isPlaying && Date.now() - lastHeartbeatAt > 20000) {
        sendListenerHeartbeat();
      }
    });
  });

  sendListenerHeartbeat();
  window.setInterval(sendListenerHeartbeat, 20000);
  window.addEventListener("pagehide", () => {
    if (navigator.sendBeacon) {
      navigator.sendBeacon(`/api/listeners?id=${encodeURIComponent(sessionId)}&leave=1`);
    }
  });

  // Gestione modulo invio brani AI
  const form = document.getElementById("track-submit-form");
  const feedback = document.getElementById("form-feedback");

  if (form && feedback) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      feedback.className = "form-feedback";

      const artistName = form.artist_name.value.trim();
      const artistEmail = form.artist_email.value.trim();
      const artistCity = form.artist_city.value.trim();
      const trackLanguage = form.track_language.value.trim();
      const trackTitle = form.track_title.value.trim();
      const aiTool = form.ai_tool.value;
      const trackUrl = form.track_url.value.trim();
      const trackFile = form.track_file && form.track_file.files ? form.track_file.files[0] : null;
      const consent = form.release_consent.checked;

      if (!artistName || !artistEmail || !trackLanguage || !trackTitle || !aiTool) {
        feedback.textContent = "Compila tutti i campi obbligatori contrassegnati con *.";
        feedback.classList.add("is-error");
        return;
      }

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(artistEmail)) {
        feedback.textContent = "Inserisci un indirizzo email valido (es. nome@esempio.com).";
        feedback.classList.add("is-error");
        return;
      }

      if (!trackFile && !trackUrl) {
        feedback.textContent = "Carica un file audio dal dispositivo oppure incolla un link (Google Drive, Dropbox, ecc.).";
        feedback.classList.add("is-error");
        return;
      }

      if (!trackFile && !/^https?:\/\/\S+$/i.test(trackUrl)) {
        feedback.textContent = "Inserisci un link valido al file audio (che inizi con http:// o https://).";
        feedback.classList.add("is-error");
        return;
      }

      if (trackFile && trackFile.size > 15 * 1024 * 1024) {
        feedback.textContent = "Il file supera i 15 MB massimi consentiti. Carica un MP3 più leggero o usa un link Google Drive.";
        feedback.classList.add("is-error");
        return;
      }

      if (!consent) {
        feedback.textContent = "Devi accettare la liberatoria per poter inviare il brano.";
        feedback.classList.add("is-error");
        return;
      }

      const submitBtn = form.querySelector('button[type="submit"]');
      const originalBtnText = submitBtn ? submitBtn.textContent : "";
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = trackFile ? "Caricamento file in corso..." : "Invio in corso...";
      }

      try {
        const fd = new FormData();
        fd.append("artistName", artistName);
        fd.append("artistEmail", artistEmail);
        fd.append("artistCity", artistCity);
        fd.append("trackLanguage", trackLanguage);
        fd.append("trackTitle", trackTitle);
        fd.append("aiTool", aiTool);
        fd.append("trackUrl", trackUrl);
        fd.append("consent", consent ? "true" : "false");
        if (trackFile) {
          fd.append("trackFile", trackFile);
        }

        const res = await fetch("/api/submissions", {
          method: "POST",
          body: fd
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data.ok) {
          feedback.textContent = data.error || "Errore durante l'invio. Riprova tra qualche istante o scrivi a info@radioairelive.com.";
          feedback.classList.add("is-error");
          return;
        }

        form.reset();
        feedback.textContent =
          `Brano "${trackTitle}" ricevuto e registrato (ID: ${data.id})! ` +
          `La nostra redazione lo ascolterà per l'inserimento in palinsesto. ` +
          `Conferma liberatoria (${data.liberatoriaVersion || "Dicembre 2026"}): licenza gratuita e NON esclusiva per la messa in onda e promozione su Radio AIRE Live, senza cessione dei diritti e revocabile in qualsiasi momento scrivendo a info@radioairelive.com.`;
        feedback.classList.add("is-success");
      } catch (_) {
        feedback.textContent = "Errore di connessione durante l'invio. Riprova o scrivi direttamente a info@radioairelive.com.";
        feedback.classList.add("is-error");
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalBtnText;
        }
      }
    });
  }

  // Onde sonore neon animate sullo sfondo dell'hero
  const waveCanvas = document.getElementById("wave-canvas");
  if (waveCanvas && waveCanvas.getContext) {
    const ctx = waveCanvas.getContext("2d");
    let phase = 0;

    function resizeWave() {
      waveCanvas.width = waveCanvas.offsetWidth;
      waveCanvas.height = waveCanvas.offsetHeight;
    }

    function drawWaves() {
      const w = waveCanvas.width;
      const h = waveCanvas.height;
      ctx.clearRect(0, 0, w, h);

      const waves = [
        { amp: 28, freq: 0.008, speed: 0.025, color: "rgba(16, 185, 129, 0.32)", yOff: 0.52 },
        { amp: 22, freq: 0.011, speed: -0.02, color: "rgba(34, 211, 238, 0.26)", yOff: 0.56 },
        { amp: 26, freq: 0.007, speed: 0.018, color: "rgba(249, 115, 22, 0.25)", yOff: 0.48 }
      ];

      waves.forEach((wave) => {
        ctx.beginPath();
        ctx.strokeStyle = wave.color;
        ctx.lineWidth = 2;
        for (let x = 0; x <= w; x += 6) {
          const boost = isPlaying ? 1.45 : 1;
          const y = h * wave.yOff + Math.sin(x * wave.freq + phase * wave.speed * 40) * wave.amp * boost;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      });

      phase += 0.03;
      window.requestAnimationFrame(drawWaves);
    }

    resizeWave();
    window.addEventListener("resize", resizeWave);
    drawWaves();
  }
})();
