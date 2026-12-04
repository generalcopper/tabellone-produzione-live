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

## Scarico automatico operativo

Dal 4 dicembre 2026 il servizio `hub-ddt-automation` importa i DDT e scarica le giacenze anche con Hub chiuso. Lo scheduler controlla la copia cloud ogni 5 minuti; l'estrazione Danea resta in sola lettura ogni 30 minuti. Il ciclo cloud non avvia né modifica il gestionale.

La gestione dei movimenti è condivisa da Hub, Tabellone Write, Concamarise, Prisma ed Estrusore. Movimento, giacenza per magazzino/proprietario e revisione vengono confermati in una transazione unica. Le rettifiche assolute rifiutano una quantità diventata obsoleta; due scarichi contemporanei non possono consumare le stesse disponibilità. Le scritture sulle altre collezioni conservano il comportamento Firebase originale. Le schede aperte prima dell'aggiornamento devono essere ricaricate una volta.

La conferma DDT è idempotente e conserva gli identificativi e i riferimenti storici. Un completato modificato alla fonte, un movimento storico mancante, una distinta ambigua, una disponibilità insufficiente o una quantità che richiederebbe arrotondamenti producono una segnalazione: nessun ricalcolo automatico del pregresso. Lo stato è visibile nella sezione DDT. L'eventuale riapertura richiede un'azione esplicita e registra l'operazione; i riferimenti incompleti ne impediscono l'esecuzione.

Il selettore AUTO/MANUALE comanda ora il servizio, per gli amministratori autorizzati. Se il servizio non risponde, il browser non esegue uno scarico alternativo. `stockSafetyValidated` è stato attivato soltanto dopo le prove transazionali e la riconciliazione delle 1.182 giacenze aggregate. Non disabilitare il protocollo o ripetere il cutover: `scripts/stock-cutover.mjs` è uno strumento operativo esplicito, non un componente della build UI.

`source-server.mjs` e `Dockerfile.source` restano il servizio di sola lettura esistente. `server.mjs` e `Dockerfile` sono il servizio autonomo DDT. Entrambi leggono esclusivamente la copia già validata; non contengono credenziali Danea.

## Collaudo del motore e delle scritture condivise

- 29 prove su Firestore Emulator: concorrenza, retry, rettifiche obsolete, trasferimenti, produzione e annullamento atomici, permessi, cronologia, fonte superata e isolamento dei documenti da verificare.
- 1 prova di passaggio: backup obbligatorio, blocco se i dati cambiano durante la preparazione, attivazione separata e verifica dello storico.
- 83 regressioni applicative, 20 test del pacchetto e 65 controlli browser della nuova UI superati. I 65 controlli sono stati ripetuti anche con gestione DDT lato server.
- Confronto su 29 documenti reali senza scritture: 26 piani identici; 3 distinte con frazioni vengono segnalate anziché arrotondate.
- Prova reale: un DDT pendente ha creato esattamente gli 8 movimenti previsti. Un secondo ciclo ha creato zero movimenti e zero completati aggiuntivi. Tutti i 9.253 movimenti e i 1.576 completati precedenti sono rimasti identici; tutte le 1.182 giacenze sono riconciliate.

I test dell'emulatore sono in `tests/stock-emulator`; richiedono un Firestore Emulator su `127.0.0.1:8871`, le dipendenze dichiarate in quella cartella e quelle del servizio. Usano soltanto dati sintetici e non richiedono credenziali live. Avviare emulatore e test nella stessa macchina/namespace. Non usare il database reale per le prove.

## Stato del rilascio del 4 dicembre 2026

Automazione e protezione condivisa operative: Hosting `c780e934e229dcb0` (12 asset, 273 file estranei e configurazione preservati), regole `ed88c54b-bf9c-4275-8bdb-ab3825b63837`, Cloud Run `hub-ddt-automation-00002-z4t`. Backup privato verificato prima dell'attivazione. Controllo pianificato ogni 5 minuti. Le 33 segnalazioni storiche sono conservate per verifica; non rappresentano nuovi scarichi falliti. Nessun avviso al magazzino è stato inviato durante il collaudo.

La correzione del cambio sezione è inclusa: la Home è nascosta quando una vista è aperta e non traspare durante le transizioni. Rilascio dedicato precedente `1cd8c08ef0df8bdd`.

Interfaccia `ui-2026-12-04-r1` pubblicata nella versione Hosting `05d22fd40503f706`: 7 asset verificati, 275 file preservati byte per byte, configurazione e regole invariate. Build identica al bundle dello ZIP ricevuto; 20 test del pacchetto, 83 regressioni condivise e 65 controlli browser isolati superati. Riferimento: `VALIDAZIONE_UI.json`.

Rilascio precedente della sorgente Danea:

La nuova sorgente DDT e l’interfaccia sono pubblicate. Sono stati verificati 23 file rilasciati e conservati 256 file estranei. La vecchia sorgente Drive e i file rimangono disponibili soltanto per recupero/compatibilità delle pagine già aperte; non sono stati eliminati perché non è stato possibile completare il censimento degli utilizzatori della cartella. Nessun avviso a Matteo è stato inviato.

## Pubblicazione

Il pacchetto contiene solo l'Hub, non l'intero sito Firebase. Non lanciare un deploy completo del sito da questa cartella. La pubblicazione deve clonare l'ultima versione realmente online e sovrapporre solo i file autorizzati, mantenendo configurazione e altri file identici. Confrontare nuovamente la versione live prima di rilasciare.

Amazon, Bionee, Picking, WhatsApp, le code di produzione e il proxy ordini Apps Script non fanno parte di questo intervento. Il vecchio file Drive va eliminato soltanto dopo averne confermato gli utilizzatori; la sua rimozione fisica non è implicita nella modifica grafica.

Nel pacchetto non sono inclusi backup Firestore, XML aziendali, password o chiavi private.
