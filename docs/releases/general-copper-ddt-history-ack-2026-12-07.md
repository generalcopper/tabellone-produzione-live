# DDT storici riconosciuti, inventario conservato

Stato finale verificato il 7 dicembre 2026, ore 12:36 Europe/Rome.

Su richiesta del titolare, i 39 DDT storici individuati sono ora marcati `historical` e non generano errori o nuovi avvisi nell'Hub General. Nessun movimento, documento completato o saldo è stato modificato dall'attivazione del bypass. Le anomalie originarie restano documentate nei backup e nelle evidenze di audit.

| Controllo finale | Esito |
|---|---|
| DDT storici riconosciuti | 39 |
| Segnalazioni DDT nell'Hub General | 0, prima 35 |
| Coda operativa pending / blocked / review | 0 |
| Movimenti esistenti | 9.268, invariati dal bypass |
| DDT completati | 1.580, invariati dal bypass |
| Confronto inventario, movimenti, completati e protocollo | Impronta SHA-256 identica prima, dopo e al controllo finale |
| DDT 1576 e 1577 | 30 taniche, 30 tappi, 8 scatole ciascuno; una sola operazione per documento |
| DDT 1578 | Elaborato autonomamente alle 12:30; 480 pezzi, un movimento, una sola operazione |
| Ciclo reale successivo | Ore 12:35; zero blocchi, zero nuovi scarichi, nessun errore |
| Monitor NUC | Aggiornato, online, schermo intero, RDP connesso |

## Ambito e protezione dei prossimi DDT

L'elenco è esplicito: 29 DDT di gennaio con riferimenti a movimenti non più disponibili, quattro con codici di componenti rinominati, due con movimenti aggiuntivi storici, tre assenti dalla copia attuale e uno cambiato alla fonte. Non è un'esclusione generale basata sull'età del documento.

Ogni riconoscimento è legato alle impronte della copia Danea e del documento completato esistenti. Una modifica successiva di queste impronte o una nuova assenza riporta il documento da verificare. I tre documenti già assenti mantengono il proprio stato solo mentre l'assenza corrisponde a quella riconosciuta. Una riapertura o un secondo scarico dei documenti riconosciuti è impedito. Le 553 regole di consumo precedentemente approvate restano attive; i nuovi DDT continuano a essere controllati e scaricati automaticamente.

Il conteggio diagnostico dei DDT scaricati passa da 1.477 a 1.473 perché quattro documenti senza errore strutturale vengono ora classificati come storici riconosciuti. I completati rimangono 1.580 e nessuna quantità cambia.

## Ripristino della correzione storica precedente

Prima dell'avvertimento del titolare erano stati corretti sei documenti, eliminando nove movimenti duplicati e allineando quattro codici. Questa operazione è stata interamente annullata alle 12:20:40: ripristinati gli stessi nove movimenti, i sei documenti originali e i valori dei 16 saldi interessati, con verifica esatta e coerenza tra registri e saldi. I 29 DDT di gennaio non sono stati ricalcolati. Lo script di riconciliazione è stato disabilitato per scritture in produzione; resta utilizzabile soltanto in simulazione o nell'emulatore.

Backup del ripristino: `orgs/generalcopper/hubDdtReconciliations/certain_1e05860fba15ee91bbfa2c8aceb6d53fbf41bea3df916a36397b0b72b5ff60f6`, stato `rolled-back`.

Backup atomico dei soli stati riconosciuti: `orgs/generalcopper/hubDdtHistoryAcknowledgements/owner_20261207_c00846a2ee6e7f7bfdf0d27c`, SHA-256 `c00846a2ee6e7f7bfdf0d27c4a92339823564a15939416bb7c3678db32777498`.

## Rilascio e verifiche

Motore: commit `469b06d6af09b6bed5a99cee90d72bd6cfa94af1`, revisione `hub-ddt-automation-ack-469b06d6af`, immagine `sha256:cfedf2dbf23b4df1d8da5eb6d4d452d102e29b03e74237ab8bca6332d963908f`. Sostituito solo `store.mjs` nell'immagine realmente in uso; impostazioni, policy di consumo e accessi conservati.

Monitor: commit `dcf95c9e7e387460a86728328ad1860b88f34b83`, versione Hosting `e2072c2d5aaa9fb6`. Modificati solo `hub-metrics.js` e `kiosk.js`; altri 22 file e configurazione Hosting preservati dalla versione live `24fefc476cb3139a`. Impronte pubbliche verificate; API anonime ancora protette.

[Collaudo automatico completato](https://github.com/generalcopper/tabellone-produzione-live/actions/runs/47810995164): 96 verifiche superate, incluse quantità, visualizzazione e privacy, transazioni atomiche, letture ripetute, modifiche successive, concorrenza e blocco dei doppi scarichi.

Evidenze complete: [general-copper-ddt-history-ack-2026-12-07.json](general-copper-ddt-history-ack-2026-12-07.json). L'impronta di inventario, registri e completati al bypass e al controllo finale è `bb437b6af2dcb2de2ab0a38028cf46e289a6984e6e150e4378b26cc0e8428601`.

Un eventuale ripristino futuro deve partire dagli stati salvati nel backup, dopo aver verificato modifiche successive. Non riattivare la riconciliazione dei vecchi movimenti e non riscaricare i documenti storici.
