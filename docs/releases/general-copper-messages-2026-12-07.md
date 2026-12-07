# General Copper — messaggi operativi del 7 dicembre 2026

La vista display annuncia ora nuovi ordini, DDT emessi, arrivi merce e variazioni documentali rilevate nelle copie Danea. Il DDT acquisito nell’Hub e lo scarico confermato restano eventi distinti. Le azioni e correzioni dei registri Hub mostrano numeri, date, conteggi e quantità, senza nomi di clienti, fornitori, prodotti o importi.

Copie identiche, letture retrocesse e modifiche alla copertura storica non diventano false attività. Il primo caricamento resta una base di confronto. L’assenza di un documento è descritta come assenza dalla copia, non come cancellazione accertata. È una lettura delle variazioni disponibili, non un audit di stampe o cambiamenti annullati fra esportazioni.

- Commit applicativo: `bedf8d33b324a02c3a12a3f2d6e025c5a3f8b39a`.
- CI: run `47775045999`, verifiche e pubblicazione riuscite.
- 46 test calcoli/eventi/privacy, 57 Picking, 9 scenari eventi in Chromium, 4 freschezza, tre risoluzioni/avatar.
- Rilascio: `sites/general-copper-centro-operativo/versions/54cb2f699d06a0df`, 07:51:42 UTC.
- Solo `kiosk.js`, `kiosk-metrics.js`, `hub-metrics.js` modificati; altri 21 file e configurazione Hosting preservati.
- API anonime ancora 401; nessuna scrittura gestionale.
- NUC: controllate le impronte dei tre script effettivamente eseguiti. Connessione online, accesso valido, Hub live, schermo intero nativo. Il profilo Chrome dedicato è stato riaperto e la diagnostica temporanea è stata rimossa; ripristino normale verificato alle 07:55:38 UTC.
- La cattura facoltativa dello schermo non è stata eseguita: la policy PowerShell del NUC impedisce l’avvio dello script. La policy non è stata modificata; versione e schermo intero sono stati verificati con il browser e lo stato nativo del monitor.

Prove nei JSON allegati a questo documento. Ripristino alla versione `1bf3074a35aa8a48`, con verifica preventiva del rilascio corrente.
