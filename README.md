# Repertoar

Web aplikacija (PWA) za repertoar i setliste benda. Radi na iPadu, iPhoneu i laptopu, i bez interneta.

## Instalacija na iPad / iPhone

1. U Safariju otvori link GitHub Pages stranice.
2. Share → **Add to Home Screen**.
3. Otvori ikonicu s početnog ekrana. Nakon prvog otvaranja radi i offline.

## Šta ima

- **Pjesme**: pretraga (bez obzira na č/ć/š/ž), filteri po žanru, tempu, vokalu, listi i tonalitetu; dodavanje, uređivanje i brisanje pjesama. Kod izvođača se otvara lista postojećih (traži i bez kvačica), a isto ime napisano s/bez č, ć, š, ž, đ se automatski spaja u jedno – verziju s kvačicama.
- **Grupne izmjene**: Pjesme → Odaberi → označi više pjesama (ili „Odaberi prikazane“) → Uredi / + U setlistu / Obriši.
- **Tekst i akordi**: na pjesmi „Nađi tekst i akorde“ otvara pretragu (Google, pesmarica.rs, tekstovi.net, Ultimate Guitar, YouTube); tekst zalijepiš u aplikaciju. Prepoznaje akorde iznad teksta i ChordPro format (`[Am]tekst`), transpozicija ♭/♯ (H = si, B = si-bemol), auto-scroll i veličina slova na bini. Tekstovi se čuvaju samo na uređaju i u backupu, ne u repou.
- **Šta dalje?**: na bini (✨) ili u setlisti (✨ Prijedlog) predlaže pjesme koje se dobro nastavljaju na trenutnu – po tonalitetu (isti, paralelni, susjedni u kvintnom krugu), tempu/BPM-u (isti, diži, smiri), žanru, ritmu i vokalu; preskače ono što je već u setlisti ili svirano te večeri (20+ s na bini) i isti izvođač zaredom. Radi bez interneta.
- **Setliste**: pravljenje, kopiranje, pauze; redoslijed povlačenjem ≡ (prst ili miš), a „Uredi“ daje strelice i uklanjanje. „Odaberi“ označava više pjesama u setlisti → Uredi / ▶ Bina / + U setlistu / Ukloni iz setliste; dugmad setliste ostaju gore i kad skrolaš.
- **Bina**: velik prikaz pjesme s tonalitetom, tempom i ritmom; tap ili swipe za sljedeću/prethodnu, radi i s Bluetooth pedalom (←/→ pjesma, ↑/↓ ili Page Up/Down lista tekst pa prelazi na sljedeću); ekran se ne gasi. Na pjesmi bez teksta odmah su linkovi za tekst i akorde (Google, pesmarica.rs, tekstovi.net, Ultimate Guitar, YouTube) i „Zalijepi tekst“; 🔎 gore radi isto i kad tekst već postoji.
- **Backup**: izvoz i uvoz JSON fajla (Više → Izvezi backup).

## Zajednički repertoar (bend)

Više → **Napravi bend**: podaci s uređaja idu u Firebase (Firestore), a ti postaješ **vođa**. U bend se ulazi samo preko **pozivnog linka** koji vođa napravi: *Link za uređivanje* ili *Link samo za gledanje*. Pjesme **briše samo vođa** (ostali ih mogu dodavati i mijenjati; uvoz backupa i vraćanje početnog spiska su također samo za vođu). Vođa vidi članove, mijenja im uloge (Samo gleda / Uređuje / Vođa), uklanja ih i može poništiti sve stare linkove. Pravila u bazi (`firestore.rules`) to provode – bez člana nema ni čitanja ni pisanja.

Izmjene stižu kod svih za par sekundi; offline izmjene se pošalju kad se vrati internet. Transpozicija, veličina slova i „večeras svirano“ ostaju lični (po uređaju).

Podešavanje Firebasea (jednom): Authentication → Sign-in method → **Anonymous** uključiti; Firestore Database napraviti; Rules zamijeniti sadržajem `firestore.rules` i Publish. Kod: `sync.js`, SDK je u `vendor/firebase.js` (da radi offline).

Bez benda se podaci čuvaju lokalno na uređaju (localStorage). Početni spisak je u `data/songs.json` (675 pjesama iz `Repertoar_zajednicki.xlsx`).

## Razvoj

Bez build koraka – obični HTML/CSS/JS.

```bash
python3 -m http.server 8000
# na iPadu u istoj mreži: http://<IP-laptopa>:8000
```

Kad mijenjaš fajlove, povećaj `VERSION` u `sw.js` da se offline keš osvježi.
