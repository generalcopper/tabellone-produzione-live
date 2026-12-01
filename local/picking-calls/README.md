# Chiamate WhatsApp per Amazon FBA

Chiamate dallo stesso account WhatsApp del NUC, con voce maschile Ryan di Qwen3-TTS generata interamente sul NUC. Audio preparato prima della chiamata e riprodotto dal thread audio del browser. Nessun collegamento al centralino General Copper.

## Regole

- Flag Chiamata indipendente da Email e WhatsApp; assente significa disattivato. Tutti i flag chiamata restano disattivati finché l'amministratore li sceglie.
- Soltanto preparazioni Amazon FBA ancora aperte, ricontrollate dal backend prima della concessione del tentativo.
- Avvio nel minuto 14:00 Europe/Rome, inclusa ora legale. Nessun recupero dopo il minuto e nessuna richiamata automatica.
- Un tentativo al giorno per destinatario e per numero. Una chiamata alla volta; eventuali destinatari che non rientrano nel minuto non vengono chiamati in ritardo.
- Test soltanto sul numero salvato del titolare, con autorizzazione monouso di pochi minuti. Non abilita il suo flag permanente.
- Consenso, account, numero e revisioni ricontrollati all'avvio. Credenziale HMAC separata da quella dei messaggi.
- Picking mostra risposta, senza risposta, rifiuto, occupato, errore, esito incerto e risultato dell'audio. La riproduzione completa non equivale a conferma di ascolto umano.

## Trasporto

`worker.cjs` è il servizio LocalService LGTrading Picking Calls, collegato al browser WhatsApp esistente. Registro persistente prima del tentativo; si ritentano le ricevute, mai la chiamata.

`transport.cjs` controlla soltanto la propria chiamata. `call-microphone.cjs` collega la sorgente sintetica sia al controllo iniziale WAGetUserMedia sia all'ingresso nativo voipAcquireMediaStream. Le chiamate estranee e le altre operazioni passano alle funzioni originali.

`call-audio-clock.cjs` usa il sink silenzioso di Chromium per i contesti audio della chiamata: nel browser LocalService l'uscita fisica fermava il clock degli AudioWorklet. `audio-stream.cjs` usa un buffer WebAudio già caricato, evitando il ritmo variabile dei timer JavaScript. L'audio parte solo dopo risposta, acquisizione nativa attiva e microfono non silenziato. La fine del messaggio richiede anche il segnale vocale rilevato da WhatsApp. Funzioni, permessi e risorse vengono ripristinati alla chiusura.

La libreria WhatsApp installata non è stata aggiornata. Al browser esistente sono aggiunte soltanto le opzioni autoplay e consenso microfono richieste dalle chiamate.

## Voce locale

`setup-expressive-voice.cjs` prepara Python 3.12.16 e dipendenze in voice-runtime, senza modificare PATH. Versioni in requirements-voice.lock.txt. Il runtime Microsoft C++ x64, necessario a PyTorch, è installato da Microsoft dopo verifica della firma, senza riavvio; procedura in install-speech-runtime.ps1.

`download-expressive-voice.py` scarica il modello ufficiale Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice, revisione 85e237c12c027371202489a0ec509ded67b5e4b5, e verifica i file con gli hash pubblicati. Il modello comprende il tokenizer vocale.

`expressive-voice.py` genera test e promemoria FBA con Ryan in italiano, in modalità offline, CPU limitata a due thread e priorità ridotta. Richiede almeno 4,5 GiB disponibili e si arresta se la memoria disponibile scende sotto 1,5 GiB. Il modello viene scaricato dalla memoria alla fine. L'argomento fba rigenera solo il promemoria.

I candidati restano in data/voice-candidate. Dopo verifica, con il task chiamate fermo, `promote-expressive-voice.cjs` aggiorna i WAV mantenendo i nomi originali e una copia della voce precedente. Il worker verifica formato, identità della voce e SHA-256 prima della chiamata. Nicola/Kokoro e i relativi script rimangono disponibili come ripristino; la voce Paola del kiosk è invariata.

## Verifiche e pubblicazione

71 test backend/emulatore passati: consensi, revisioni, classificazione FBA, ora legale, duplicati, numero condiviso, prove riservate al titolare e ricevute tardive. Test UI dei tre flag e degli esiti a 320/390/600 px passati. Test trasporto: grant scaduto, acquisizione sintetica nativa, sink silenzioso, esiti reali, ripristino e chiamata estranea protetta.

`native-capture-probe.cjs` misura la sorgente nell'acquisizione interna di WhatsApp senza comporre numeri; `worklet-probe.cjs` controlla il rendering WebAudio. La prova reale del 1 dicembre 2026 alle 15:16 Europe/Rome con Ryan ha registrato risposta, segnale vocale, messaggio completo e avvio audio nello stesso ciclo di osservazione della risposta. Il titolare ha confermato il funzionamento e approvato la voce.

Pubblicazione API limitata a pickingEmailApi e pickingCallApi. Hosting clona il live e sostituisce soltanto picking-notifications.js/.css, picking.js e picking.html, preservando gli altri 255 file.

Riferimenti tecnici: https://github.com/wwebjs/whatsapp-web.js/pull/201825 e https://github.com/QwenLM/Qwen3-TTS. Le API VoIP interne possono cambiare; in caso di indisponibilità si interrompe il tentativo senza dedurre un esito positivo.
