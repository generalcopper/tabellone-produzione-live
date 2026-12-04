# Hub Inventario: interfaccia rinnovata

Pubblicata il 4 dicembre 2026 su richiesta esplicita dell’utente. Il contenuto grafico proviene dallo ZIP `hub_inventario_ui_r1(1).zip`, SHA-256 `2cb32be2939d38f37afa048ab8a976f0140eacfb8455a2f46f9ecd92f6b1937d`. La build è byte per byte uguale al bundle ricevuto.

- Versione precedente: `ebc834b0f72e4485`.
- Versione pubblicata: `05d22fd40503f706`.
- Sovrapposti soltanto 7 file elencati in `apps/hub-inventario/VALIDAZIONE_UI.json`; 275 file estranei conservati identici. Nessuna cancellazione dei vecchi asset.
- Manifest e configurazione confrontati con la versione live, verificati nuovamente prima della pubblicazione. Tutti i 7 asset verificati dopo il rilascio; HTML, JS e CSS verificati anche sul dominio web.app.
- Regole Firestore invariate: `9c30cd74-829d-408d-916b-6e9e4d4cc29e`. Nessun deploy backend, nessuna modifica a dati, IAM, Danea, Drive, code o messaggistica.

Validazione: 20 test del pacchetto, 83 regressioni condivise e tutti i gate di `check-ordered-warehouse.mjs` superati. Browser Chrome isolato con SDK Firebase simulato, dati sintetici e blocco totale delle richieste ai servizi reali: 65 controlli a 390/1024/1440 px, zero errori JS e zero tentativi di scrittura aziendale. Verificati menu, login annullato, magazzini, liste e dettaglio DDT, blocco completamento incompleto, modale PF con footer visibile e annullamento, scorciatoie e logout. I 370 ID operativi della pagina precedente sono presenti; gli 8 ID rimossi appartenevano soltanto a link CSS.

Il loader del test `stock-startup.test.cjs` ora ignora le query di versione quando legge un asset locale. Le asserzioni operative sono invariate.

L’accesso Google reale e gli scarichi sui dati di produzione non sono stati eseguiti durante questo collaudo. Il motore autonomo DDT resta inattivo; l’AUTO già esistente continua a richiedere la pagina aperta. Nessuna comunicazione a Matteo.

Il rollback consiste nel rilasciare la precedente versione Hosting indicata, dopo verifica di eventuali pubblicazioni successive. Non eseguire un deploy completo del repository: contiene differenze preesistenti rispetto ad altre app live.

## Correzione cambio sezioni

Rimossa la dissolvenza delle viste principali; la Home viene nascosta mentre una sezione è attiva. Layout e logica dati invariati. 65 verifiche browser isolate superate, con ulteriori asserzioni di opacità piena della sezione e Home non visibile a ogni navigazione. Pubblicati solo HTML e CSS nella versione `1cd8c08ef0df8bdd`, precedente `05d22fd40503f706`: 280 file preservati, configurazione identica e contenuti pubblicati verificati.
