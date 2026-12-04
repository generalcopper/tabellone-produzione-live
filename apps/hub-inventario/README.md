# Hub Inventario — General Copper

URL e nomi dei file pubblicati restano `hub_inventario.html` e `hub_app.js`.

## Interfaccia (ristrutturazione del 4 dicembre 2026, `ui-2026-12-04-r1`)

- `public/hub_inventario.html`: struttura della pagina. Menu laterale a gruppi (Operazioni, Imballaggi e materie prime, Prodotti finiti, Archivio), barra superiore con percorso e stato, dashboard, viste e modali con testata, corpo scorrevole e piè fisso. Tutti gli ID storici sono conservati (`tests/fixtures/ui-contracts.json`).
- `public/hub_inventario.css`: **unico** foglio di stile, organizzato per livelli (token, shell, primitive, tabelle, viste, modali, dashboard, sezioni, responsive). Sostituisce i richiami a `hub-ui/style-2…10.css` e `hub-ui/danea-source.css`; i vecchi file restano disponibili per compatibilità.
- `public/hub-ui/shell.js`: solo presentazione (titolo e percorso della vista attiva, area del grafico, utente nel menu su telefono, scorciatoie dalla dashboard, contatore DDT da verificare preso dall'evento `HubDaneaDdtCountsUpdated`). Sostituisce i richiami a `layout-5…8.js`; i vecchi file restano disponibili per compatibilità. Non legge né scrive Firestore.
- `public/hub-ui/fonts/`: Archivo variabile (latino, licenza SIL OFL in `OFL-Archivo.txt`), servito dal sito: nessuna richiesta a servizi esterni.
- `public/hub-ui/layout-1…4.js`, `danea-source.js`: invariati, salvo la versione di cache di `hub_app.js` in `layout-4.js`.
- `templates/*.html`: viste DDT clienti, fatturato, fatture fornitore e categorie PF.
- `src/*.js`: moduli JavaScript. `mainModule.js` conserva il nucleo condiviso, senza una riscrittura funzionale. Gli stili prima iniettati da script (tabelle, distinta base, interruttore AUTO/MANUALE, modale categorie PF) ora stanno nel foglio unico.
- `scripts/modules.json`: ordine vincolante dei moduli.

Palette: ardesia `#18211F`, carta `#F1F3F1`, verderame `#176B5B` per azioni e selezione, rame `#B4612F` per marchio e grafico; stati con colori dedicati. Punti di rottura: 1200 px (menu fisso, come lo script), 960 px (navigazione in basso, tabelle a schede gestite dallo script), 720 px (modali come pannelli dal basso). Su telefono restano nascoste le stesse voci di prima (DDT fornitori, Movimenti, Categorie).

Eseguire `npm ci`, `npm run build`, `npm test`. La build ricompone `public/hub_app.js`: non modificare direttamente il bundle. I template sono inclusi nella build, senza richieste aggiuntive durante la navigazione. `tests/ui.test.mjs` verifica che gli ID storici esistano, che etichette e icone puntino a elementi presenti e che lo script non faccia riferimento a ID nuovi inesistenti.

Non rinominare gli ID DOM, gli eventi `HubInventorySession`, `HubDaneaAgentiFpCodesUpdated`, `HubDaneaDdtCountsUpdated`, gli oggetti `HubInv`, `__HUB`, `HubDaneaDdt`, le collezioni o i campi condivisi. Per aprire il progetto in locale usare un server HTTP; l'accesso Firebase richiede un dominio autorizzato.

File da pubblicare per questo rilascio: `hub_inventario.html`, `hub_inventario.css`, `hub_app.js`, `hub-ui/layout-4.js`, `hub-ui/shell.js`, `hub-ui/fonts/archivo-latin-var.woff2`, `hub-ui/fonts/OFL-Archivo.txt`. I vecchi `hub-ui/style-*.css`, `hub-ui/layout-5…8.js` e `hub-ui/danea-source.css` non sono più richiamati dalla pagina; online possono restare finché le pagine già aperte vengono ricaricate.

## Lettura Danea e sicurezza

La nuova sorgente `hub-danea-source` espone soltanto i DDT della copia Danea già validata. Richiede un token Firebase valido e l'abilitazione Hub in `powderUsers`. Non contiene credenziali Danea, non si collega al gestionale e non può scrivere nel database. La lettura Danea resta ogni 30 minuti. Il browser verifica ogni minuto se la copia cloud è cambiata; questo controllo non avvia una nuova esportazione Danea.

Le giacenze Hub continuano a usare i listener Firestore esistenti. I DDT completati conservano le chiavi `numero__data`, le impronte del parser e tutti i riferimenti ai movimenti. Il parser economico è quello esistente, conservato per compatibilità.

## Scarico automatico: distinguere i due livelli

Il percorso attuale di completamento/scarico dell'Hub è preservato, compreso il selettore AUTO/MANUALE locale. L'AUTO attuale richiede questa pagina aperta. Questo rilascio non lo trasforma in un servizio indipendente dal browser.

`services/ddt/planner.mjs`, `store.mjs` e `server.mjs` sono il nuovo motore in collaudo: **non è pubblicato né attivato**. Il piano puro è testato; la parte transazionale richiede ulteriori prove di integrazione. Il blocco `stockSafetyValidated` non va impostato a true: Write, Concamarise, Prisma ed Estrusore possono scrivere movimenti da una giacenza calcolata in precedenza. Una transazione del solo DDT non impedisce un successivo movimento manuale obsoleto. Serve un protocollo comune verificato prima dell'attivazione autonoma.

`source-server.mjs` e `source.mjs` sono invece il servizio di sola lettura. Usare `Dockerfile.source` soltanto per tale servizio. Il `Dockerfile` del motore non fa parte del rilascio operativo.

## Stato del rilascio del 4 dicembre 2026

Interfaccia `ui-2026-12-04-r1` pubblicata nella versione Hosting `05d22fd40503f706`: 7 asset verificati, 275 file preservati byte per byte, configurazione e regole invariate. Build identica al bundle dello ZIP ricevuto; 20 test del pacchetto, 83 regressioni condivise e 65 controlli browser isolati superati. Riferimento: `VALIDAZIONE_UI.json`.

Rilascio precedente della sorgente Danea:

La nuova sorgente DDT e l’interfaccia sono pubblicate. Sono stati verificati 23 file rilasciati e conservati 256 file estranei. La vecchia sorgente Drive e i file rimangono disponibili soltanto per recupero/compatibilità delle pagine già aperte; non sono stati eliminati perché non è stato possibile completare il censimento degli utilizzatori della cartella. Nessun avviso a Matteo è stato inviato.

## Pubblicazione

Il pacchetto contiene solo l'Hub, non l'intero sito Firebase. Non lanciare un deploy completo del sito da questa cartella. La pubblicazione deve clonare l'ultima versione realmente online e sovrapporre solo i file autorizzati, mantenendo configurazione e altri file identici. Confrontare nuovamente la versione live prima di rilasciare.

Amazon, Bionee, Picking, WhatsApp, le code di produzione e il proxy ordini Apps Script non fanno parte di questo intervento. Il vecchio file Drive va eliminato soltanto dopo averne confermato gli utilizzatori; la sua rimozione fisica non è implicita nella modifica grafica.

Nel pacchetto non sono inclusi backup Firestore, XML aziendali, password o chiavi private.
