import asyncio
import hashlib
import json
import os
import random
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

import edge_tts
import requests
from bs4 import BeautifulSoup

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AUDIO_DIR = os.path.join(BASE_DIR, "audio")
DATA_DIR = os.path.join(BASE_DIR, "data")
PLAYLIST_PATH = os.path.join(BASE_DIR, "js", "playlist.js")

os.makedirs(AUDIO_DIR, exist_ok=True)
os.makedirs(DATA_DIR, exist_ok=True)

HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}

AIRE_RSS = "https://news.google.com/rss/search?q=(AIRE+OR+consolato+OR+Farnesina+OR+%22italiani+all%27estero%22+OR+cittadinanza+OR+passaporto)+-tv+-streaming+-partita+-calcio+-rugby+-serie+-probabili+-pagelle+-calciomercato&hl=it&gl=IT&ceid=IT:it"
RSS_SOURCES = [
    "https://www.ansa.it/sito/notizie/mondo/mondo_rss.xml",
    "https://www.ansa.it/sito/ansait_rss.xml",
]

ZODIAC_SIGNS = [
    ("Ariete", "♈", "21 Mar - 19 Apr"),
    ("Toro", "♉", "20 Apr - 20 Mag"),
    ("Gemelli", "♊", "21 Mag - 20 Giu"),
    ("Cancro", "♋", "21 Giu - 22 Lug"),
    ("Leone", "♌", "23 Lug - 22 Ago"),
    ("Vergine", "♍", "23 Ago - 22 Set"),
    ("Bilancia", "♎", "23 Set - 22 Ott"),
    ("Scorpione", "♏", "23 Ott - 21 Nov"),
    ("Sagittario", "♐", "22 Nov - 21 Dic"),
    ("Capricorno", "♑", "22 Dic - 19 Gen"),
    ("Acquario", "♒", "20 Gen - 18 Feb"),
    ("Pesci", "♓", "19 Feb - 20 Mar"),
]

HOROSCOPE_TEMPLATES = [
    "Giornata brillante per iniziative personali e contatti con l'Italia: una chiamata inattesa porta buonumore.",
    "Energia in crescita sul lavoro e nei nuovi progetti: fidati del tuo istinto e cura i dettagli.",
    "Clima sereno negli affetti: dedica tempo alle persone care, anche a distanza, e concediti una pausa.",
    "Opportunità interessanti all'orizzonte: una notizia dall'estero o un incontro apre una nuova strada.",
    "Ottimo momento per fare ordine nei piani della settimana: determinazione e calma ti premiano.",
    "Creatività alle stelle: ascolta buona musica, condividi le tue idee e lasciati ispirare.",
    "Piccole soddisfazioni economiche o lavorative: mantieni la rotta senza farti distrarre.",
    "Dialogo favorito in famiglia e in amore: una parola sincera chiarisce ogni dubbio.",
    "Desiderio di movimento e novità: ottimo giorno per organizzare un viaggio o un nuovo inizio.",
    "Concentrazione al top: porti a termine un impegno importante con grande sicurezza.",
    "Atmosfera leggera e socievole: le connessioni con la community ti regalano nuovi spunti.",
    "Intuizione profonda e sensibilità: segui ciò che ti fa stare bene e ricarica le batterie.",
    "Fascino e carisma in primo piano: oggi riesci a convincere chi ti ascolta con naturalezza.",
    "Equilibrio interiore ritrovato: una passeggiata o un momento di relax rimette tutto in prospettiva.",
    "Notizie positive sul fronte professionale: un impegno passato inizia a dare i suoi frutti.",
    "Voglia di casa e tradizioni: un piatto italiano o una videochiamata scalda il cuore.",
    "Spirito pratico vincente: risolvi con rapidità una questione che rimandavi da giorni.",
    "Nuove amicizie all'estero si rafforzano: accetta un invito senza esitare.",
    "Momento ideale per imparare qualcosa di nuovo o pianificare un obiettivo per il nuovo anno.",
    "Pazienza e diplomazia saranno le tue armi migliori per gestire una piccola sfida quotidiana.",
    "Sorpresa romantica o complicità speciale in arrivo nella seconda parte della giornata.",
    "Ottima forma fisica e mentale: sfrutta questo slancio per dedicarti alle tue passioni.",
    "Chiarezza nelle scelte finanziarie: un consiglio fidato ti aiuta a fare la mossa giusta.",
    "Sogni ambiziosi prendono forma concreta: fai il primo passo con entusiasmo e fiducia.",
]

MONTHS_IT = [
    "gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno",
    "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre",
]


def clean_summary_text(raw_html, title):
    """Extracts 1-2 clean complete sentences from RSS description without boilerplate."""
    if not raw_html:
        return ""
    desc = BeautifulSoup(raw_html, "html.parser").get_text(" ", strip=True)
    desc = re.sub(r"\s+", " ", desc).strip()
    desc = re.sub(r"\s*\(ANSA\)\s*[-–]?\s*", "", desc, flags=re.I).strip()
    if not desc or desc.lower().startswith("l'articolo"):
        return ""
    if len(desc) > 280:
        cut = desc[:280]
        last_dot = max(cut.rfind("."), cut.rfind("!"), cut.rfind("?"))
        desc = cut[:last_dot + 1] if last_dot > 80 else cut.rsplit(" ", 1)[0].rstrip(".,;: ") + "."
    elif desc[-1] not in ".!?":
        desc = desc.rstrip(".,;: ") + "."
    if title.lower()[:30] in desc.lower()[:50]:
        return ""
    return desc


SPAM_KEYWORDS = (
    "dove guardare", "in tv", "streaming", "probabili formazioni",
    "pagelle", "pronostico", "calciomercato", "serie a", "serie b",
    "champions", "europa league", "prem rugby", "monza - milan",
)


def is_noisy_title(title):
    low = title.lower()
    if any(k in low for k in SPAM_KEYWORDS):
        return True
    letters = [c for c in title if c.isalpha()]
    if letters and sum(1 for c in letters if c.isupper()) > len(letters) * 0.6:
        return True
    return False


def fetch_tg_news(limit=5):
    """Fetches AIRE / Italians-abroad headlines + Mondo/Italia summaries from RSS."""
    items = []
    seen = set()

    # 1. Up to 3 specific AIRE / Italiani all'estero / Consolato news
    try:
        r = requests.get(AIRE_RSS, headers=HEADERS, timeout=12)
        if r.status_code == 200:
            root = ET.fromstring(r.content)
            for el in root.findall(".//item"):
                if len(items) >= 3:
                    break
                t_el = el.find("title")
                l_el = el.find("link")
                if t_el is None or not t_el.text:
                    continue
                raw_t = re.sub(r"\s+", " ", t_el.text).strip()
                # Strip trailing " - Source Name" added by Google News
                title = re.sub(r"\s+-\s+[^-]+$", "", raw_t).strip().rstrip(".,;:")
                if title in seen or len(title) < 15 or is_noisy_title(title):
                    continue
                seen.add(title)
                items.append({
                    "title": title,
                    "summary": "",
                    "link": l_el.text.strip() if l_el is not None and l_el.text else "",
                })
    except Exception as e:
        print(f"AIRE RSS error: {e}")

    # 2. Fill remaining up to `limit` with ANSA Mondo & Italia full-summary news
    for url in RSS_SOURCES:
        if len(items) >= limit:
            break
        try:
            r = requests.get(url, headers=HEADERS, timeout=12)
            if r.status_code != 200:
                continue
            root = ET.fromstring(r.content)
            for el in root.findall(".//item"):
                if len(items) >= limit:
                    break
                t_el = el.find("title")
                d_el = el.find("description")
                l_el = el.find("link")
                if t_el is None or not t_el.text:
                    continue
                title = re.sub(r"\s+", " ", t_el.text).strip().rstrip(".,;:")
                if title in seen or len(title) < 12:
                    continue
                desc = clean_summary_text(d_el.text if d_el is not None else "", title)
                if len(desc) < 40:
                    continue
                seen.add(title)
                items.append({
                    "title": title,
                    "summary": desc,
                    "link": l_el.text.strip() if l_el is not None and l_el.text else "",
                })
        except Exception as e:
            print(f"RSS error ({url}): {e}")
    return items


def build_daily_horoscope(date_str):
    """Builds deterministic daily horoscope for all 12 zodiac signs with guaranteed zero duplicates."""
    rng = random.Random(date_str)
    daily_pool = rng.sample(HOROSCOPE_TEMPLATES, len(ZODIAC_SIGNS))
    results = []
    for idx, (name, symbol, dates) in enumerate(ZODIAC_SIGNS):
        h = int(hashlib.md5(f"{date_str}:{name}".encode("utf-8")).hexdigest()[:8], 16)
        results.append({
            "sign": name,
            "symbol": symbol,
            "dates": dates,
            "text": daily_pool[idx],
            "amore": 3 + (h % 3),
            "lavoro": 3 + ((h >> 3) % 3),
            "fortuna": 3 + ((h >> 6) % 3),
        })
    return results


def get_mp3_duration(path, fallback=45):
    """Returns MP3 duration in integer seconds."""
    try:
        from mutagen.mp3 import MP3
        return max(5, int(round(MP3(path).info.length)))
    except Exception:
        return fallback


async def synthesize_mp3(text, voice, out_path, rate="+0%"):
    communicate = edge_tts.Communicate(text, voice, rate=rate)
    await communicate.save(out_path)


def update_playlist_durations(tg_dur, oro_dur):
    """Updates duration and entries for tg.mp3 and oroscopo.mp3 in js/playlist.js."""
    with open(PLAYLIST_PATH, "r", encoding="utf-8") as f:
        content = f.read()

    # Remove previous tg / oroscopo blocks if present
    content = re.sub(
        r"\s*\{\s*title:\s*\"Telegiornale Flash — Radio AIRE\"[\s\S]*?\},?",
        "",
        content,
    )
    content = re.sub(
        r"\s*\{\s*title:\s*\"Oroscopo del Giorno — Radio AIRE\"[\s\S]*?\},?",
        "",
        content,
    )

    tg_block = f"""  {{
    title: "Telegiornale Flash — Radio AIRE",
    artist: "Redazione Radio AIRE Live",
    tag: "Notiziario",
    src: "audio/tg.mp3",
    duration: {tg_dur}
  }},"""

    oro_block = f"""  {{
    title: "Oroscopo del Giorno — Radio AIRE",
    artist: "Rubrica Radio AIRE Live",
    tag: "Oroscopo",
    src: "audio/oroscopo.mp3",
    duration: {oro_dur}
  }},"""

    # Insert TG after Jingle 2, and Oroscopo after Jingle 4
    content = content.replace(
        '    src: "audio/jingle_due.mp3",\n    duration: 7\n  },',
        '    src: "audio/jingle_due.mp3",\n    duration: 7\n  },\n' + tg_block,
        1,
    )
    content = content.replace(
        '    src: "audio/jingle_quattro.mp3",\n    duration: 7\n  },',
        '    src: "audio/jingle_quattro.mp3",\n    duration: 7\n  },\n' + oro_block,
        1,
    )

    with open(PLAYLIST_PATH, "w", encoding="utf-8") as f:
        f.write(content)


def main():
    now = datetime.now(timezone.utc)
    date_iso = now.strftime("%Y-%m-%d")
    date_it = f"{now.day} {MONTHS_IT[now.month - 1]} {now.year}"

    tg_items = fetch_tg_news(limit=5)
    horoscopes = build_daily_horoscope(date_iso)

    tg_lines = [
        f"Radio AIRE Live, Telegiornale Flash di oggi {date_it}. Un saluto a tutti gli italiani nel mondo...",
    ]
    transitions = [
        "Iniziamo con questa notizia:",
        "Passiamo ora a un altro aggiornamento:",
        "E ancora:",
        "Proseguiamo:",
        "In chiusura:",
    ]
    for i, item in enumerate(tg_items):
        intro = transitions[i] if i < len(transitions) else "Inoltre:"
        line = f"\n\n{intro} {item['title']}."
        if item["summary"]:
            line += f" {item['summary']}"
        line += " ..."
        tg_lines.append(line)
    tg_lines.append("\n\nÈ tutto per questa edizione del Telegiornale di Radio AIRE Live. Buon proseguimento d'ascolto con la nostra musica!")
    tg_script = "\n".join(tg_lines)

    oro_lines = [
        f"Oroscopo del giorno di Radio AIRE Live per oggi {date_it}.",
    ]
    for h in horoscopes:
        oro_lines.append(f"{h['sign']}: {h['text']}")
    oro_lines.append("Buona giornata ovunque vi troviate nel mondo da Radio AIRE Live!")
    oro_script = " ".join(oro_lines)

    tg_mp3 = os.path.join(AUDIO_DIR, "tg.mp3")
    oro_mp3 = os.path.join(AUDIO_DIR, "oroscopo.mp3")

    asyncio.run(synthesize_mp3(tg_script, "it-IT-DiegoNeural", tg_mp3, rate="-7%"))
    asyncio.run(synthesize_mp3(oro_script, "it-IT-ElsaNeural", oro_mp3))

    tg_dur = get_mp3_duration(tg_mp3, 55)
    oro_dur = get_mp3_duration(oro_mp3, 65)

    daily_data = {
        "updated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "date_it": date_it,
        "tg_duration": tg_dur,
        "oroscopo_duration": oro_dur,
        "tg_items": tg_items,
        "horoscopes": horoscopes,
    }
    with open(os.path.join(DATA_DIR, "daily.json"), "w", encoding="utf-8") as f:
        json.dump(daily_data, f, indent=2, ensure_ascii=False)

    print(f"Generated tg.mp3 ({tg_dur}s), oroscopo.mp3 ({oro_dur}s), and data/daily.json for {date_it}.")


if __name__ == "__main__":
    main()
