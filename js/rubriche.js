(() => {
  const tgListEl = document.getElementById("tg-news-list");
  const tgDateEl = document.getElementById("daily-date-tg");
  const oroDateEl = document.getElementById("daily-date-oro");
  const zodiacPillsEl = document.getElementById("zodiac-pills");
  const oroDetailEl = document.getElementById("oro-detail");
  const specialAudio = document.getElementById("special-audio");
  const btnTg = document.getElementById("btn-play-tg");
  const btnOro = document.getElementById("btn-play-oro");
  const radioAudio = document.getElementById("radio-audio");
  const playBtn = document.getElementById("play-btn");
  const trackTitleEl = document.getElementById("track-title");
  const trackArtistEl = document.getElementById("track-artist");
  const trackTagEl = document.getElementById("track-tag");

  const TG_HOURS = new Set([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
  const ORO_HOURS = new Set([8, 13, 18, 21]);

  let dailyData = null;
  let activeSpecial = null;
  let wasRadioPlaying = false;
  let lastTriggeredSlot = "";

  function stars(n) {
    const count = Math.max(1, Math.min(5, Number(n || 3)));
    return "★".repeat(count) + "☆".repeat(5 - count);
  }

  function renderHoroscope(index) {
    if (!dailyData || !dailyData.horoscopes || !dailyData.horoscopes[index]) return;
    const h = dailyData.horoscopes[index];
    document.querySelectorAll(".zodiac-pill").forEach((el, i) => {
      el.classList.toggle("active", i === index);
    });
    if (oroDetailEl) {
      oroDetailEl.innerHTML = `
        <div class="oro-sign-title">${h.symbol} ${h.sign} <span style="font-size:0.78rem;color:var(--text-muted);font-weight:500;">(${h.dates})</span></div>
        <div class="oro-sign-text">${h.text}</div>
        <div class="oro-stars">
          <span>Amore: ${stars(h.amore)}</span>
          <span>Lavoro: ${stars(h.lavoro)}</span>
          <span>Fortuna: ${stars(h.fortuna)}</span>
        </div>
      `;
    }
  }

  function renderDailyData(data) {
    dailyData = data;
    if (tgDateEl) tgDateEl.textContent = `${data.date_it} • In onda ogni ora (:00, 07:00–23:00)`;
    if (oroDateEl) oroDateEl.textContent = `${data.date_it} • In onda alle 08:30, 13:30, 18:30, 21:30`;

    if (tgListEl && Array.isArray(data.tg_items)) {
      tgListEl.innerHTML = data.tg_items
        .map(
          (item, idx) => `
          <li class="tg-item">
            <div class="tg-item-title">${idx + 1}. ${item.title}</div>
            ${item.summary ? `<div class="tg-item-summary">${item.summary}</div>` : ""}
          </li>
        `
        )
        .join("");
    }

    if (zodiacPillsEl && Array.isArray(data.horoscopes)) {
      zodiacPillsEl.innerHTML = data.horoscopes
        .map(
          (h, idx) =>
            `<button type="button" class="zodiac-pill${idx === 0 ? " active" : ""}" data-idx="${idx}">${h.symbol} ${h.sign}</button>`
        )
        .join("");
      zodiacPillsEl.querySelectorAll(".zodiac-pill").forEach((btn) => {
        btn.addEventListener("click", () => renderHoroscope(Number(btn.getAttribute("data-idx"))));
      });
      renderHoroscope(0);
    }
  }

  function resetButtons() {
    if (btnTg) {
      btnTg.textContent = "▶ Ascolta il TG";
      btnTg.classList.remove("is-playing");
    }
    if (btnOro) {
      btnOro.textContent = "▶ Ascolta Oroscopo";
      btnOro.classList.remove("is-playing");
    }
  }

  function stopSpecialAudio(resumeRadio) {
    if (!specialAudio) return;
    specialAudio.pause();
    specialAudio.currentTime = 0;
    activeSpecial = null;
    resetButtons();
    if (resumeRadio && wasRadioPlaying && playBtn && radioAudio && radioAudio.paused) {
      wasRadioPlaying = false;
      playBtn.click();
    } else {
      wasRadioPlaying = false;
    }
  }

  function startSpecialAudio(type, isScheduled) {
    if (!specialAudio) return;
    const isSame = activeSpecial === type && !specialAudio.paused;
    if (isSame && !isScheduled) {
      stopSpecialAudio(true);
      return;
    }

    if (radioAudio && !radioAudio.paused && playBtn) {
      wasRadioPlaying = true;
      playBtn.click();
    }

    activeSpecial = type;
    resetButtons();
    const src = type === "tg" ? "audio/tg.mp3" : "audio/oroscopo.mp3";
    specialAudio.src = `${src}?t=${Date.now()}`;
    specialAudio.play().then(() => {
      if (type === "tg" && btnTg) {
        btnTg.textContent = "⏹ Ferma il TG";
        btnTg.classList.add("is-playing");
        if (isScheduled && trackTitleEl) {
          trackTitleEl.textContent = "Telegiornale Flash — Radio AIRE";
          if (trackArtistEl) trackArtistEl.textContent = "Edizione Oraria Live";
          if (trackTagEl) trackTagEl.textContent = "Notiziario";
        }
      } else if (type === "oroscopo" && btnOro) {
        btnOro.textContent = "⏹ Ferma Oroscopo";
        btnOro.classList.add("is-playing");
        if (isScheduled && trackTitleEl) {
          trackTitleEl.textContent = "Oroscopo del Giorno — Radio AIRE";
          if (trackArtistEl) trackArtistEl.textContent = "Rubrica Quotidiana Live";
          if (trackTagEl) trackTagEl.textContent = "Oroscopo";
        }
      }
    }).catch(() => {
      activeSpecial = null;
      resetButtons();
    });
  }

  window.toggleSpecialAudio = function (type) {
    startSpecialAudio(type, false);
  };

  if (specialAudio) {
    specialAudio.addEventListener("ended", () => stopSpecialAudio(true));
  }

  // Controllo orari stabiliti per chi è sintonizzato in diretta
  setInterval(() => {
    if (!radioAudio || radioAudio.paused) return;
    const now = new Date();
    const hh = now.getHours();
    const mm = now.getMinutes();
    const slotKey = `${now.toDateString()}-${hh}:${mm}`;
    if (slotKey === lastTriggeredSlot) return;

    if (mm === 0 && TG_HOURS.has(hh)) {
      lastTriggeredSlot = slotKey;
      startSpecialAudio("tg", true);
    } else if (mm === 30 && ORO_HOURS.has(hh)) {
      lastTriggeredSlot = slotKey;
      startSpecialAudio("oroscopo", true);
    }
  }, 5000);

  fetch("data/daily.json?t=" + Date.now())
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (data) renderDailyData(data);
    })
    .catch(() => {});
})();
