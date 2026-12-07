# Repertoar

Web aplikacija (PWA) za repertoar i setliste benda. Radi na iPadu, iPhoneu i laptopu, i bez interneta.

## Instalacija na iPad / iPhone

1. U Safariju otvori link GitHub Pages stranice.
2. Share → **Add to Home Screen**.
3. Otvori ikonicu s početnog ekrana. Nakon prvog otvaranja radi i offline.

## Šta ima

- **Pjesme**: pretraga (bez obzira na č/ć/š/ž), filteri po žanru, tempu, vokalu, listi i tonalitetu; dodavanje, uređivanje i brisanje pjesama.
- **Grupne izmjene**: Pjesme → Odaberi → označi više pjesama (ili „Odaberi prikazane“) → Uredi / + U setlistu / Obriši.
- **Setliste**: pravljenje, kopiranje, redoslijed, pauze.
- **Bina**: velik prikaz pjesme s tonalitetom, tempom i ritmom; tap ili swipe za sljedeću/prethodnu, radi i s Bluetooth pedalom (strelice / Page Up/Down); ekran se ne gasi.
- **Backup**: izvoz i uvoz JSON fajla (Više → Izvezi backup).

Podaci se čuvaju lokalno na uređaju (localStorage). Početni spisak je u `data/songs.json` (675 pjesama iz `Repertoar_zajednicki.xlsx`).

## Razvoj

Bez build koraka – obični HTML/CSS/JS.

```bash
python3 -m http.server 8000
# na iPadu u istoj mreži: http://<IP-laptopa>:8000
```

Kad mijenjaš fajlove, povećaj `VERSION` u `sw.js` da se offline keš osvježi.
