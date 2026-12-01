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

## Collaudo e pubblicazione

71 test backend/emulatore passati, compresi consensi, revisioni, classificazione FBA, fuso orario, duplicati, numero condiviso, prove riservate al titolare e ricevute tardive. Test UI dei tre flag e degli esiti a 320/390/600 px passati. Test locale del trasporto: grant scaduto, solo microfono sintetico, chiamata estranea protetta, ripristino delle risorse.

Verifica interna NUC del PCM attraverso RTP/Opus: 151 pacchetti, 144960 campioni decodificati, RMS 0.1152, picco 0.7410; nessuna chiamata telefonica durante questa misura. Il collaudo reale WhatsApp è ancora in corso: non considerare questa misura una conferma dell'ascolto sul telefono.

Pubblicazione API limitata a pickingEmailApi e pickingCallApi. Hosting clona la versione live e sostituisce soltanto picking-notifications.js/.css, picking.js e picking.html, preservando gli altri file.

Riferimento tecnico sperimentale esaminato: https://github.com/wwebjs/whatsapp-web.js/pull/201825 (head 198f7ad4fd9c7e00af6cf1d78a0c57a6666cf187). Le API VoIP interne possono cambiare; in caso di indisponibilità si interrompe il tentativo e non si deduce un esito positivo.
