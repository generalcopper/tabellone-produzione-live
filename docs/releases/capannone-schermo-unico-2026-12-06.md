# Capannone: schermo unico e ritorno sulla scheda

Pubblicato il 6 dicembre 2026 alle 21:47 Europe/Rome su https://tabellone-produzione-liv-e313e.firebaseapp.com/minimal-originale/capannone_3d.html .

Il pacchetto approvato mantiene il centro operativo in una schermata sui monitor orizzontali da 1100×600 e conserva l'ultima vista coerente durante il recupero delle letture al ritorno sulla scheda, per non più di 15 secondi. Autenticazione, firme, scadenze, frequenza di lettura e comandi restano invariati.

- Hosting: `d1340cc638bb4bd2`; rollback: `5e293302931f4a07`.
- Commit distribuito: `7023200d96636caff84090288cc4edb567189ef5`.
- [Workflow superato](https://github.com/generalcopper/tabellone-produzione-live/actions/runs/47699613707).
- 8 file sostituiti, 2 nuovi; tutti gli altri 277 file live e la configurazione Hosting preservati partendo dalla versione realmente pubblicata.
- Controlli del progetto superati, 57 regressioni Picking superate, 32 combinazioni di layout e 4 casi di ritorno sulla scheda in Chromium superati. Test browser con dati simulati.
- Verifica indipendente degli URL pubblici: 39/39 file del pacchetto corrispondenti agli SHA-256 approvati.
- Nessuna scrittura ai dati aziendali. Resta distinta la verifica visiva sul monitor reale con dati autenticati.

La pipeline conserva la mappa completa dei file e la configurazione precedenti nell'artefatto `capannone-single-screen-deployment-proof`; il pacchetto consegnato include la stessa prova in `verifiche/schermo-unico-versione-precedente.json` e il nuovo rilascio in `verifiche/schermo-unico-rilascio.json`.

Non distribuire l'intero repository sopra le versioni manuali più recenti di Picking e degli altri servizi. Per ogni successivo rilascio verificare prima la versione Hosting effettiva.
