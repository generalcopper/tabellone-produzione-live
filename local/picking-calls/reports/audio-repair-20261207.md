# Ripristino audio chiamate FBA — 7 dicembre 2026

Richiesta finale: una sola chiamata alle 14:00 Europe/Rome per ciascun destinatario abilitato, solo in presenza di preparazioni FBA aperte. Nessun richiamo automatico. Politica backend, registro tentativi, destinatari, voce e interfaccia invariati.

## Riscontro delle chiamate del 7 dicembre

- Ludovico: avvio 14:00:21, risposta 14:00:28, chiusura 14:00:54. Il backend aveva registrato COMPLETE, ma i log nativi documentano l'interruzione dell'audio.
- Imad: avvio 14:00:58, risposta 14:01:16, chiusura 14:01:27. ANSWERED / COMPLETE, 10,7709 secondi di audio, nessun errore di scrittura né riavvio nativo durante il messaggio.

Nella prima chiamata WhatsApp attendeva l'individuazione di un'uscita audio fisica. Alle 14:00:34 il callback di playback risultava fermo da 5.579 ms: AudioDriverRestart ha fermato la cattura vocale e avviato ulteriori riavvii. Il buffer locale proseguiva e il precedente controllo lo scambiava per una consegna completa. La chiamata rimaneva aperta, coerentemente con quanto segnalato dal destinatario.

## Correzione

- L'uscita dei soli contesti audio posseduti dall'automazione resta sul sink silenzioso già predisposto; evita la ricerca delle periferiche fisiche. Le chiamate estranee passano alla funzione originale.
- La voce attende la disponibilità effettiva del playback nativo WhatsApp.
- Una riacquisizione o perdita dell'ingresso, oppure uno stallo durante il messaggio, impedisce l'esito COMPLETE.
- Un secondo di margine dopo il messaggio precede la chiusura.
- Ogni esito dettagliato viene conservato separatamente in data/results, oltre a last-result.json.

## Verifiche

- Fixture browser superata: uscita senza enumerazione hardware, uscita estranea preservata, readiness ritardata/assente, riavvio della cattura durante la voce, esiti nativi, grant scaduto, ripristino delle funzioni e protezione delle chiamate estranee.
- Tre test esistenti della politica backend superati, compresa la finestra esclusiva delle 14:00 e il blocco delle ricevute tardive.
- Prova completa sul browser WhatsApp del NUC, senza comporre numeri: tre inizializzazioni del sink in 0 ms; cattura nativa sintetica valida; 168.576 frame vocali rilevati; voce fino a 10,592 s su 10,7709 s, seguiti dalla coda di silenzio; buffer completo; una sola acquisizione nativa; zero chiamate.
- Backup preventivo del runtime e della voce disponibile sul NUC. Pubblicazione limitata a worker.cjs, transport.cjs e call-audio-clock.cjs. Servizio messaggi WhatsApp mantenuto attivo.
- Nessuna nuova chiamata reale di prova: la verifica sul telefono del destinatario resta alla successiva esecuzione ordinaria.

Verifica dopo la pubblicazione: servizio chiamate READY, versione 2026-12-07-audio, zero ricevute pendenti; servizio messaggi READY. I tre file installati corrispondono alla versione verificata. Commit applicativo ded9ee5. Nessuna modifica al backend o alla pianificazione.
