# Avvisi WhatsApp etichette BRT

Richiesta del titolare del 1 dicembre 2026: aggiungere al motore WhatsApp sul NUC un breve avviso colloquiale con il numero reale delle etichette BRT appena stampate, per chi ha il canale WhatsApp attivo. Il numero 10 è un esempio, mai un valore fisso.

## Funzionamento

- Un lettore sul PC BRT esamina i report conclusi, verifica l'hash del report e la catena del registro, la ricevuta immutabile di stampa, il PDF verificato e la corrispondenza tra pagine e colli. Richiede una sola copia, formato VEVOR verificato, driver riuscito e coda stampante svuotata. Un'esportazione PDF o la sola messa in coda non producono avvisi. La stampante non dispone di una conferma fisica indipendente: il livello di prova resta quello del ciclo BRT esistente.
- I lotti stampati nello stesso ciclo sono aggregati in un solo evento. Nessun dato del cliente o dell'ordine, PDF, telefono o indirizzo viene trasferito: solo identificativi tecnici, impronte, tempi e quantità.
- Il lettore firma tramite la chiave Ed25519 BRT già protetta da DPAPI sul dispositivo. La chiave privata rimane sul PC BRT. L'API WhatsApp verifica la chiave pubblica fissata, lo scopo dedicato, i tempi, lo schema e il conteggio.
- La transazione server registra ricevute ed evento nelle collezioni WhatsApp già protette. Ogni stampa e ogni destinatario sono deduplicati, anche dopo timeout, riavvio o un nuovo report di recupero. Un evento che contiene ricevute già registrate conta soltanto quelle nuove.
- Sono selezionati solo utenti con WhatsApp attivo, account abilitato, email verificata e numero/revisione correnti. Il flag email è indipendente. La validità viene controllata di nuovo prima dell'invio.
- Il NUC utilizza il compositore esistente e Qwen3 locale per scegliere tra formulazioni verificate. Nome, numero reale, dati di ordini e prodotti non vengono passati al modello. Se il modello è occupato o indisponibile, rimane una frase breve con dati verificati. Il nuovo testo non aggiunge ordini, indicazioni sulle scorte o orari di ritiro.
- Scadenza 15 minuti dalla stampa, nessun recupero precedente all'attivazione, nessun reinvio automatico dopo esito WhatsApp incerto. Il lettore controlla ogni minuto; il NUC continua a leggere la coda ogni 30 secondi.

## Installazione effettiva

- Backend: esclusivamente `pickingWhatsAppApi`, progetto `tabellone-produzione-liv-e313e`, revisione `pickingwhatsappapi-00010-zot`, attiva dal 01/12/2026 12:04:25 Europe/Rome. Nessuna distribuzione Hosting o delle altre funzioni.
- NUC: `C:\ProgramData\LGTrading\PickingWhatsApp\conversation.cjs`, versione `2026-12-01-brt-labels`, SHA-256 `4af5bf0e125b7331ee21a5bff718bc13ba3b22542e2088921411473d5497dd23`. Backup in `backups\brt-labels-20261201\conversation.cjs`. Il solo task WhatsApp è stato fermato dopo pausa e verifica di zero invii in corso, poi riavviato come LocalService; sessione e archivio SQLite conservati. Limiti CPU/memoria originali invariati.
- PC BRT: `C:\Users\Utente\AppData\Local\LG-Control-Center\brt-runtime\notifications\whatsapp`. Task aggiuntivo `LG Control Center - BRT WhatsApp`, account Utente, livello Limited, una volta al minuto, IgnoreNew, durata massima due minuti. Nessun cambiamento ai file operativi, agli orari, alle autorizzazioni, alla stampa o al browser BRT.
- Attivazione comune: `2026-12-01T11:07:11.713Z` (12:07:11 Europe/Rome), millisecondi `1796123231713`. Campo server `pickingWhatsAppConfig/system.brtLabelsActivatedAt`; file locale `activation.json`. Alla verifica risultano due destinatari con WhatsApp attivo.
- `install.ps1 -Since <millisecondi>` è eseguito dalla cartella installata; non consente di sovrascrivere un'attivazione esistente. `state.json` conserva gli eventi accettati e `status.json` l'ultimo esito. Questi file runtime non vanno copiati in Git.

## Verifica

- 36 test backend con emulatore Firestore isolato: autenticazione, firma, scadenze, idempotenza concorrente, dati alterati, attivazione, disabilitazioni, cambio numero, indipendenza email e tutti i flussi WhatsApp precedenti.
- 27 test locali: composizione, singolare/plurale, conteggio, variazione senza ripetizioni, invio e ricevute.
- 4 test del lettore: conteggi multi-lotto, assenza di stampa, prove alterate, identità del protocollo condiviso.
- Prova sui documenti BRT reali del ciclo 11:50: esattamente cinque etichette in due lotti, senza chiamate di rete né ristampe.
- Prova con la mini IA reale sul NUC: modalità `local`, frase con dieci etichette di esempio generata senza invio. Nessun messaggio fittizio ai destinatari.
- Verificata firma con la vera chiave locale e chiave pubblica dell'API. API live rifiuta richiesta BRT senza firma valida (401). NUC aggiornato tornato READY; lettore BRT READY con zero stampe antecedenti recuperate. La prima consegna operativa avverrà con un nuovo lotto realmente stampato.

Per fermare soltanto questi avvisi, disabilitare il task `LG Control Center - BRT WhatsApp`; non fermare il monitor o il ciclo BRT. Qualsiasi ripristino del compositore deve avvenire con il solo worker WhatsApp in pausa e senza invii in corso.
