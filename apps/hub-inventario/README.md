# Hub Inventario — General Copper

URL e nomi dei file pubblicati restano `hub_inventario.html` e `hub_app.js`.

## Modifiche grafiche

- `public/hub_inventario.html`: struttura della pagina.
- `public/hub_inventario.css`: stile principale.
- `public/hub-ui/style-*.css`: stili successivi, nell'ordine originario della cascata. Gli ID sono conservati.
- `public/hub-ui/layout-*.js`: comportamento della pagina estratto dagli script HTML nell'ordine originario.
- `public/hub-ui/danea-source.*`: stato della lettura Danea.
- `templates/*.html`: viste DDT clienti, fatturato, fatture fornitore e categorie PF.
- `src/*.js`: moduli JavaScript. `mainModule.js` conserva il nucleo condiviso, senza una riscrittura funzionale.
- `scripts/modules.json`: ordine vincolante dei moduli.

Eseguire `npm ci`, `npm run build`, `npm test`. La build ricompone `public/hub_app.js`: non modificare direttamente il bundle. I template sono inclusi nella build, senza richieste aggiuntive durante la navigazione.

Non rinominare gli ID DOM, gli eventi `HubInventorySession`, `HubDaneaAgentiFpCodesUpdated`, `HubDaneaDdtCountsUpdated`, gli oggetti `HubInv`, `__HUB`, `HubDaneaDdt`, le collezioni o i campi condivisi. Non spostare l'ordine degli stili e degli script senza una verifica dei flussi. Per aprire il progetto in locale usare un server HTTP; l'accesso Firebase richiede un dominio autorizzato.

## Lettura Danea e sicurezza

La nuova sorgente `hub-danea-source` espone soltanto i DDT della copia Danea già validata. Richiede un token Firebase valido e l'abilitazione Hub in `powderUsers`. Non contiene credenziali Danea, non si collega al gestionale e non può scrivere nel database. La lettura Danea resta ogni 30 minuti. Il browser verifica ogni minuto se la copia cloud è cambiata; questo controllo non avvia una nuova esportazione Danea.

Le giacenze Hub continuano a usare i listener Firestore esistenti. I DDT completati conservano le chiavi `numero__data`, le impronte del parser e tutti i riferimenti ai movimenti. Il parser economico è quello esistente, conservato per compatibilità.

## Scarico automatico: distinguere i due livelli

Il percorso attuale di completamento/scarico dell'Hub è preservato, compreso il selettore AUTO/MANUALE locale. L'AUTO attuale richiede questa pagina aperta. Questo rilascio non lo trasforma in un servizio indipendente dal browser.

`services/ddt/planner.mjs`, `store.mjs` e `server.mjs` sono il nuovo motore in collaudo: **non è pubblicato né attivato**. Il piano puro è testato; la parte transazionale richiede ulteriori prove di integrazione. Il blocco `stockSafetyValidated` non va impostato a true: Write, Concamarise, Prisma ed Estrusore possono scrivere movimenti da una giacenza calcolata in precedenza. Una transazione del solo DDT non impedisce un successivo movimento manuale obsoleto. Serve un protocollo comune verificato prima dell'attivazione autonoma.

`source-server.mjs` e `source.mjs` sono invece il servizio di sola lettura. Usare `Dockerfile.source` soltanto per tale servizio. Il `Dockerfile` del motore non fa parte del rilascio operativo.

## Stato del rilascio del 4 dicembre 2026

La nuova sorgente DDT e l’interfaccia sono pubblicate. Sono stati verificati 23 file rilasciati e conservati 256 file estranei. La vecchia sorgente Drive e i file rimangono disponibili soltanto per recupero/compatibilità delle pagine già aperte; non sono stati eliminati perché non è stato possibile completare il censimento degli utilizzatori della cartella. Nessun avviso a Matteo è stato inviato.

## Pubblicazione

Il pacchetto contiene solo l'Hub, non l'intero sito Firebase. Non lanciare un deploy completo del sito da questa cartella. La pubblicazione deve clonare l'ultima versione realmente online e sovrapporre solo i file autorizzati, mantenendo configurazione e altri file identici. Confrontare nuovamente la versione live prima di rilasciare.

Amazon, Bionee, Picking, WhatsApp, le code di produzione e il proxy ordini Apps Script non fanno parte di questo intervento. Il vecchio file Drive va eliminato soltanto dopo averne confermato gli utilizzatori; la sua rimozione fisica non è implicita nella modifica grafica.

Nel pacchetto non sono inclusi backup Firestore, XML aziendali, password o chiavi private.
