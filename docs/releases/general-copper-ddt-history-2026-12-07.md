# Automazione Danea: DDT 1577 e codici storici

**Aggiornamento successivo, ore 12:36:** i DDT storici individuati sono stati riconosciuti e rimossi dalle segnalazioni operative, con inventario conservato. Stato finale e rilascio corrente: [general-copper-ddt-history-ack-2026-12-07.md](general-copper-ddt-history-ack-2026-12-07.md). Il presente documento conserva la verifica delle regole sui 553 codici precedente a questo aggiornamento.

Verifica finale del 7 dicembre 2026, ore 12:04 Europe/Rome.

Il DDT 1577 è completato con **30 taniche, 30 tappi e 8 scatole**. La regola per i prossimi DDT è attiva su tutti i **553 codici** presenti nello storico: 539 conservano il metodo di conteggio precedente; 14 prodotti equivalenti da 5 litri usano il consumo fisico confermato dal titolare.

| Controllo | Esito |
|---|---|
| DDT 1577 | 3 movimenti, una sola operazione, nessun duplicato dopo cicli ripetuti |
| DDT 1576 | Completato e invariato |
| Codici storici controllati | 553 |
| Regole di conteggio precedente attivate | 539 |
| Prodotti da 5 litri con regola specifica | 14 |
| DDT nuovi in attesa o bloccati | 0 |
| Ultima lettura Danea verificata | 07/12/2026, 11:54:59 Europe/Rome |
| NUC | Online, sessione Danea collegata, monitor a schermo intero |
| Ultimo errore del ciclo | Nessuno |
| Modifiche ai movimenti pregressi durante l'estensione | Nessuna |

## Metodo conservato

La richiesta del titolare è «conta quello che veniva fatto prima». Il vecchio Hub arrotondava la quantità di ciascuna riga all'intero più vicino, sommava i fabbisogni dello stesso componente in tutto il DDT e arrotondava il totale del componente all'intero più vicino. Questo metodo viene conservato anche per i componenti espressi in kg o litri. Le distinte e i coefficienti esistenti restano identici.

La regola specifica delle taniche da 5 litri usa una tanica e un tappo per pezzo; le scatole da quattro si arrotondano in eccesso per comprendere quella incompleta. Il codice `61210024`, riferito a un contenitore vuoto, conserva il proprio conteggio precedente.

Ogni regola è associata al codice, alle unità già osservate e all'impronta della distinta verificata. Un cambiamento successivo di unità o distinta richiede una nuova verifica. Restano attivi i controlli su disponibilità, proprietario della scorta, sede, scritture concorrenti, duplicati e freschezza della lettura Danea.

## Confronto dello storico

Sono stati letti 1.579 documenti completati e tutti i 553 codici. Il ricalcolo ha riprodotto esattamente 1.447 scarichi registrati; altri 48 documenti corrispondono al calcolo precedente applicato alle distinte oggi presenti. Trenta documenti coinvolgono la regola specifica dei prodotti da 5 litri. Un documento con quantità negativa mantiene la richiesta di verifica. I 53 documenti completati senza scarico sono stati controllati separatamente.

Il controllo dei collegamenti ai movimenti rileva 35 documenti storici:

| Tipo | Documenti | Dettaglio |
|---|---:|---|
| Riferimento a un movimento non più presente | 29 | Componente `scat.560x370x26` |
| Codice differente tra riepilogo e movimento | 4 | `ep3 spray` → `ep3tappo`, con quantità coincidenti |
| Movimenti aggiuntivi rispetto ai riferimenti del completamento | 2 | DDT 726: 3 movimenti; DDT 982: 6 movimenti |

Questi rilievi sono documentati in [general-copper-ddt-storico-2026-12-07.csv](general-copper-ddt-storico-2026-12-07.csv). Le giacenze pregresse sono conservate: i riferimenti mancanti e i movimenti aggiuntivi richiedono una riconciliazione documentale prima di rettificare lo stock.

La coda contiene inoltre 33 segnalazioni storiche già presenti, in parte sovrapposte ai rilievi sopra: 29 riferimenti mancanti, 3 documenti assenti dalla copia corrente e un documento cambiato alla fonte. Queste segnalazioni non impediscono l'elaborazione dei nuovi DDT.

Una simulazione dei documenti passati con le distinte attuali mantiene 66 controlli manuali: 65 documenti contengono righe senza codice e uno contiene una quantità negativa. Non sono nuovi DDT bloccati e non sono stati rielaborati.

## Collaudo e rilascio

- 25 test del calcolo e delle regole di consumo superati.
- 8 test dell'archiviazione transazionale superati, inclusi scarichi concorrenti, ripetizioni e interruzioni prima della conferma.
- 57 verifiche di regressione su magazzini, proprietari della scorta e Picking superate.
- 98 scenari di quantità sui 14 codici da 5 litri verificati.
- Confronto dello storico senza errori di riproduzione del metodo precedente.
- Cicli reali ripetuti sul 1577: stessi tre movimenti e stessa unica operazione.

Commit del motore collaudato: `26c437d5413e8602c9c8879eca0b80f13e68f46c`.

[Verifica automatica completata](https://github.com/generalcopper/tabellone-produzione-live/actions/runs/47805572417).

Revisione attiva: `hub-ddt-automation-history-26c437d541`.

Immagine: `sha256:dfdd6536e5df3dc255c45db3600729e25cdbb5221c420616be65a3289a56efa2`.

Sono stati pubblicati soltanto `planner.mjs` e `consumption-policy.mjs` sull'immagine effettivamente in uso. Configurazione del servizio, interfacce e altri flussi restano invariati. Il Mac mini è stato usato per l'accesso amministrativo esistente; acquisizione e monitor operativo restano sul NUC.

## Backup e tracciabilità

L'estensione dei 13 ulteriori prodotti da 5 litri ha un backup verificato. L'attivazione dei 539 conteggi storici ha sette backup atomici, uno per gruppo, salvati insieme alle modifiche in `orgs/generalcopper/hubDdtConfigurationBackups`.

Le impronte, i riferimenti completi dei backup, gli esiti di attivazione e le prove dei cicli reali sono conservati in [general-copper-ddt-history-2026-12-07.json](general-copper-ddt-history-2026-12-07.json). L'elenco dei codici e delle rispettive regole è in [general-copper-ddt-codici-2026-12-07.csv](general-copper-ddt-codici-2026-12-07.csv).

In caso di ripristino, recuperare prima le configurazioni dai backup verificando che non siano intervenute modifiche successive; soltanto dopo tornare alla precedente revisione `hub-ddt-automation-recover-22048434d9`. I movimenti già completati mantengono le proprie identità e non vanno riscaricati.
