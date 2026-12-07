# General Copper — blocco DDT 1576 del 7 dicembre 2026

Diagnosi del 7 dicembre 2026, ore 10:43–10:49 Europe/Rome.

La connessione NUC/server, la lettura Danea e il worker cloud sono operativi. L'ultima lettura osservata è stata esportata alle 10:24:59 italiane e ricevuta alle 10:29:18. L'automazione ha controllato la coda alle 10:40 e rilevato un documento bloccato; `lastError` è nullo.

Il DDT `1576__2026-12-07`, impronta `2113796030`, contiene 30 `pz` del codice `Z0-TTHP-C66I`. La configurazione PF punta alla categoria `tanica_5_kg`, con consumi unitari: scatola `S63570017` 1/20, tappo `05020067` 1/5, tanica `61210068` 1/5. Il calcolo esistente produce 1,5 scatole, 6 tappi e 6 taniche. La frazione scatola ferma correttamente il documento.

La categoria contiene prodotti con unità diverse (kg, litri, pezzi). Non è sicuro modificare la distinta condivisa o arrotondare semplicemente 1,5 scatole. Le giacenze lette in Cerea sono sufficienti per la proposta: 1.179 scatole, 2.978 tappi e 1.984 taniche; questi valori sono una lettura, non una prenotazione.

## Esito e conferma

Il titolare ha confermato esplicitamente **30 taniche, 30 tappi, 8 scatole**. La regola per il solo articolo è stata attivata alle 11:08 italiane, dopo backup verificato. Il normale worker ha completato il DDT alle **11:09:22**: tre movimenti, consumi esatti, una sola operazione. Un secondo ciclo ha confermato assenza di doppioni; la coda effettiva Hub è a **zero**. Un ulteriore ciclo pianificato delle 11:10 ha registrato zero completamenti, zero blocchi e nessun errore.

## Correzione pubblicata

Il worker può applicare una regola esplicita per singolo prodotto, legata all'unità DDT, all'unità PF e all'impronta della distinta originale. Se questi dati cambiano, la regola si ferma per nuova verifica. L'arrotondamento per eccesso è disponibile soltanto per componenti in pezzi espressamente confermati; viene calcolato sul totale delle righe dello stesso prodotto nello stesso DDT.

Le regole non confermate mantengono il comportamento precedente. La nuova diagnosi conserva la quantità esatta che blocca il documento e non aggiorna ripetutamente lo stesso errore se gli input sono immutati. Dopo una correzione, il ciclo successivo può riprendere; restano transazione unica, identità stabili, controllo disponibilità per proprietario e sede, e protezione condivisa delle giacenze.

Il sorgente base proviene dal contenitore realmente in esercizio `hub-ddt-automation-00003-q7v`, digest `sha256:d999892cf346cf9b27b4b69e42ce675f641eeb7ce62b2f774d10f31db43dd367`, non dal vecchio archivio di build. Repository: `generalcopper/tabellone-produzione-live`, branch `codex/general-copper-ddt-20261207`.

Collaudi completati: 17 prove del pianificatore; sei scenari sull'emulatore Firestore (invii simultanei dello stesso DDT, blocco senza movimenti, ripresa dopo correzione configurazione, concorrenza per le stesse scorte, interruzione prima del commit, fonte vecchia/storico in verifica); 57 regressioni Picking e inventario. Il confronto in sola lettura su 1.578 DDT ha prodotto piani identici senza attivazione di regole. La simulazione della proposta sul documento reale produce tre movimenti: 8 scatole, 30 tappi, 30 taniche. Nessuna scrittura gestionale.

Il primo avvio dell'emulatore aveva fallito per il runtime; Java 21 ha consentito il collaudo completo. Run di verifica riuscito: https://github.com/generalcopper/tabellone-produzione-live/actions/runs/47795028084; verifica finale con 17 casi planner, sei scenari transazionali e 57 regressioni riuscita nel run https://github.com/generalcopper/tabellone-produzione-live/actions/runs/47795397210.

L'account GitHub destinato alla pubblicazione Hosting non dispone di permessi di rilascio backend. Il tentativo si è fermato prima di modificare il servizio. Il rilascio è stato eseguito tramite il percorso cloud e l'account del titolare già autorizzati, usando lo stesso servizio Cloud Build esistente; nessun ruolo IAM modificato. La build `296dae99-0007-439b-93ef-2306cc524132` ha prodotto il contenitore `sha256:a44b2d3a5291a691d75471c249c004ca03cdb912b7c2c8275e53704aee9abdff`. Revisione attiva al 100%: `hub-ddt-automation-recover-22048434d9`, dalle 11:05:44 italiane.

Modificati solo `planner.mjs`, `store.mjs` e il nuovo modulo `consumption-policy.mjs`. Ambiente, risorse, identità del servizio, autenticazione, parser, sincronizzazione e protocollo delle giacenze conservati. La verifica con regola ancora assente ha confermato il blocco sicuro alle 11:06; l'attivazione è avvenuta solo dopo la risposta del titolare.

Backup privato verificato SHA-256 prima della configurazione: `gs://hub-inventario-backups-537555699968/recovery/2026-12-07-ddt-1576/0001047da96a6201b8b9cc8f150ad19cd7cfd31a225bdf6952c9663d1cc65a80.json`, generazione `1796638080744792`. La categoria condivisa non è stata modificata. Il solo campo `ddtConsumption` del PF definisce consumi per pezzo; il retry riguarda soltanto il DDT bloccato verificato. Tutti i movimenti sono stati scritti dal worker con la transazione esistente.

Operazione registrata: `fb8b5a42bf58aec0f2920da6e83aa11206464dff2f62caf6c3da5ddc67d9b974`. Impronta regola: `a0dbab2f127f95f0b9332a0174af836706598d81688f22a24276fca020ada8f0`. Prove aggregate in `general-copper-ddt-recovery-2026-12-07.json`. Nessun nome cliente o esportazione completa nelle prove pubblicate nel repository.

La regola vale per l'articolo confermato. Altri articoli o distinte ambigue restano sottoposti a verifica; non viene applicata una conversione dedotta dal nome della categoria.

Sul NUC il documento completato e i tre consumi sono stati letti dalla sessione autorizzata. Alle 11:11:11 italiane l'interfaccia riportava «Hub live», connessione online, riepilogo «Movimenti Hub aggiornati» e intestazione senza «sola lettura». Il ripristino del browser ordinario a schermo intero è verificato nella prova di chiusura diagnostica. Non sono state modificate attività Danea, configurazioni Windows, servizi Picking o dati storici.

## Pubblicazioni successive

Il workflow `general-copper-ddt.yml` esegue soltanto le verifiche: non utilizzare l'identità di Hosting per rilasci backend. Il publisher conserva controlli sulla revisione e sul digest esatto di partenza e sui tre file collaudati; questi valori vanno aggiornati dopo confronto con il servizio realmente attivo. Un ripristino del codice non annulla i consumi legittimamente registrati e non deve riaprire questo DDT. La regola per l'articolo rimane legata alla distinta verificata; se questa cambia, serve una nuova verifica dei consumi.
