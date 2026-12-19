# Brandweer Vlaardingen live

Houdt bij wanneer de brandweer in Vlaardingen uitrukt en tekent de uitruk live op een kaart.

## Draaien via GitHub (aanbevolen)

- **GitHub Actions** (`.github/workflows/p2000.yml`) start elk uur een run die ±55 min lang elke 30 s
  de feed ophaalt en nieuwe uitrukken commit in `data/meldingen.json`.
- **GitHub Pages** (`.github/workflows/pages.yml`) publiceert de kaart uit `public/`.
  De kaart leest elke 30 s `data/meldingen.json` via de GitHub-API.

Eenmalig instellen:
1. Repo moet **openbaar** zijn (gratis Pages en Actions-minuten).
2. *Settings → Pages → Build and deployment → Source:* **GitHub Actions**.
3. *Actions → Kaart publiceren → Run workflow* en *Actions → P2000 ophalen → Run workflow*.
4. Open `https://<gebruikersnaam>.github.io/<repo>/`

Let op: geplande Actions-runs starten soms een paar minuten te laat; in dat gat kan een melding
gemist worden, omdat de feed maar enkele minuten aan berichten bevat.

## Lokaal starten

Nodig: [Node.js](https://nodejs.org) 18 of nieuwer. Geen andere installatie.

```
npm start        # live P2000-meldingen
npm run demo     # nep-meldingen om de kaart te testen
```

Open daarna http://localhost:3000

## Hoe het werkt

1. **Meldingen** – elke 30 s haalt de server de openbare P2000-feed op
   (`p2000.brandweer-berkel-enschot.nl`, een vrijwilligersproject; landelijk, laatste ±40 berichten).
2. **Filter** – alleen *Brandweerdiensten* in regio 17 (Rotterdam-Rijnmond) met "Vlaardingen" in de tekst
   of coördinaten binnen 4 km van het centrum. Hetzelfde bericht aan meerdere eenheden telt als één uitruk.
3. **Locatie** – coördinaten uit de feed, anders wordt de straat opgezocht via de PDOK Locatieserver.
4. **Route** – rijroute kazerne → incident via de OSRM-routeserver.
5. **Live** – de browser krijgt nieuwe meldingen direct binnen (Server-Sent Events), met optioneel geluid
   en een browsermelding.
6. **Historie** – opgeslagen in `data/meldingen.json` (30 dagen).

## Belangrijk: de wagen op de kaart is een schatting

Echte GPS-posities van brandweervoertuigen zijn niet openbaar. De app zet het voertuig op de route
op basis van de tijd sinds alarmering (± 2 min uitruktijd, daarna rijtijd met spoed).
Na 60 minuten geldt een melding als afgelopen.

## Aanpassen

Bovenaan `lib/core.js` in `CONFIG`:
- `kazerne` – **controleer de coördinaten** van de kazerne en pas ze zo nodig aan.
- `straalKm`, `pollSeconds`, `bewaarDagen`.
