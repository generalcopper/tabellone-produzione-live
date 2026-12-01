# Chiamate WhatsApp per Amazon FBA

Chiamate dallo stesso account WhatsApp del NUC, con voce italiana maschile Nicola (Kokoro) generata sul NUC. Nessun collegamento al centralino General Copper. Audio già preparato prima della chiamata; nessun servizio TTS esterno.

## Regole

- Nuovo flag Chiamata indipendente da Email e WhatsApp, assente = falso. Nessuna migrazione automatica dei consensi.
- Soltanto preparazioni Amazon FBA effettivamente aperte, ricontrollate dal backend prima della concessione del tentativo.
- Inizio esclusivamente nel minuto 14:00 Europe/Rome, inclusa ora legale. Nessun recupero dopo il minuto, né richiamata dopo esito incerto.
- Massimo un tentativo al giorno per destinatario e per numero. La sessione WhatsApp effettua una chiamata per volta; eventuali destinatari che non rientrano nel minuto non vengono chiamati in ritardo.
- Test soltanto sul contatto del titolare, con autorizzazione monouso di pochi minuti. Non abilita il suo flag permanente.
- Consenso, account, numero e revisioni ricontrollati al momento dell'avvio. Credenziale derivata con dominio HMAC separato, inutilizzabile per l'API messaggi.
- Esito dell'ultima chiamata in Picking. Risposta confermata dal collegamento; audio riprodotto non equivale a conferma di ascolto.

## Componenti

`functions/picking-notifications/call-service.js`: controllo server, tentativi atomici, ricevute ordinate, recupero degli esiti incerti. `pickingCallConfig/system.enabled` resta falso durante il collaudo.

`worker.cjs`: servizio LocalService separato, collegato al browser WhatsApp esistente. Registro persistente prima di ogni tentativo, ricevute ritentabili ma chiamate mai ritentate automaticamente. Task LGTrading Picking Calls.

`voice.cjs` e `install-voice.cjs`: modello Nicola già presente nella cache NUC, verifiche SHA-256, sintesi locale isolata. I modelli non restano caricati nel servizio chiamate.

`transport.cjs` e `audio-stream.cjs`: controllo di una sola chiamata propria e flusso PCM sintetico, senza microfono fisico o gestione delle chiamate in ingresso. Ripristino del collegamento microfono e del permesso al termine. Browser avviato con le opzioni audio richieste da WhatsApp Web. Nessun aggiornamento della libreria WhatsApp installata.

`call-audio-clock.cjs`: durante la sola chiamata sintetica, i nuovi AudioContext usano il sink silenzioso di Chromium. Nel browser eseguito come LocalService, il sink fisico fermava l'elaborazione quando entrava un AudioWorklet. Il costruttore e il metodo setSinkId vengono ripristinati alla chiusura. Verifica prima di comporre il numero: il clock deve avanzare. Il completamento del messaggio richiede anche il segnale vocale rilevato da WhatsApp; in caso contrario l'esito audio è FAILED (Audio non riuscito).

`call-microphone.cjs`: sorgente sintetica collegata anche all'ingresso nativo attuale di WhatsApp (`voipAcquireMediaStream`), oltre al controllo iniziale `WAGetUserMedia`. La ricerca del dispositivo restituisce la sorgente virtuale durante la sola chiamata propria. Le chiamate estranee e le altre operazioni del backend continuano sul percorso originale. Tutte le funzioni intercettate vengono ripristinate al termine.

`native-capture-probe.cjs`: inizializza la classe di acquisizione nativa di WhatsApp, senza comporre numeri, e misura il segnale prima della codifica. Verifica NUC: 34304 campioni vocali, picco 0,627, ingresso sintetico attivo e nessun ripiego sul silenzio. Cleanup prima di uscire.

`worklet-probe.cjs`: diagnostica sul NUC senza chiamate e senza microfono fisico. Prima della correzione: clock fermo, zero campioni acquisiti. Dopo: clock +2,21 s, 101888 campioni vocali acquisiti, picco 0,628. Non sostituisce il collaudo sul telefono.

## Collaudo e pubblicazione

71 test backend/emulatore passati, compresi consensi, revisioni, classificazione FBA, fuso orario, duplicati, numero condiviso, prove riservate al titolare e ricevute tardive. Test UI dei tre flag e degli esiti a 320/390/600 px passati. Test locale del trasporto: grant scaduto, solo microfono sintetico, chiamata estranea protetta, ripristino delle risorse.

Verifica interna NUC del PCM attraverso RTP/Opus: 151 pacchetti, 144960 campioni decodificati, RMS 0.1152, picco 0.7410; nessuna chiamata telefonica durante questa misura. Collaudo reale del 1 dicembre 2026, 14:57 Europe/Rome: risposta, ingresso nativo con segnale vocale valido, messaggio completo, avvio audio 1 ms dopo il collegamento. Il titolare ha confermato che funziona. La qualità timbrica di Nicola è stata giudicata troppo robotica ed è in revisione; tutti i consensi chiamata restano disattivati.

Pubblicazione API limitata a pickingEmailApi e pickingCallApi. Hosting clona la versione live e sostituisce soltanto picking-notifications.js/.css, picking.js e picking.html, preservando gli altri file.

Riferimento tecnico sperimentale esaminato: https://github.com/wwebjs/whatsapp-web.js/pull/201825 (head 198f7ad4fd9c7e00af6cf1d78a0c57a6666cf187). Le API VoIP interne possono cambiare; in caso di indisponibilità si interrompe il tentativo e non si deduce un esito positivo.
