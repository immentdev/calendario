# Imment Calendario

Strumento interno di prenotazione appuntamenti per il team Imment (alternativa a Calendly, costo zero).

## Stato

- **Fase 1 completata**: fondamenta, modello dati, login Google ristretto al dominio.
- **Fase 2 completata**: motore di disponibilità + `GET /api/slots`.
- **Fase 3 completata**: pagina pubblica `/{host}/{evento}`, prenotazione (`POST /api/bookings`), conferma `/b/{token}`, collegamento Google Calendar dalla dashboard, evento con Meet.
- **Fase 4 completata**: email via Gmail API, promemoria a 24 ore, annulla/riprogramma dal link, prenotazioni in dashboard.
- **Fase 5 completata** (tranne il deploy, vedi sotto): brand Imment, gestione di eventi e disponibilità da dashboard, configurazione di messa online.

- **Fase 6**: team e modalità di assegnazione (round robin, collettivo, host a scelta), vedi sotto.

## Team e modalità

Un **team** ha un indirizzo pubblico suo (`/{slug-del-team}/{evento}`, nello stesso spazio degli indirizzi personali) e più persone dietro. Si gestisce da `/dashboard/teams`: le persone si aggiungono per email (devono aver fatto almeno un accesso all'app), ognuna collega il proprio calendario Google. Tutte le persone del team possono modificare persone ed eventi del team.

Modalità degli eventi di team:

- **Round robin**: chi prenota vede gli orari liberi per almeno una persona; l'app assegna chi risponde, *in modo equo* (meno appuntamenti negli ultimi 30 giorni e in futuro) o *in ordine di priorità*. Se due prenotazioni arrivano insieme sullo stesso orario finiscono su persone diverse; riprogrammando si tiene la stessa persona quando è libera.
- **Collettivo**: partecipano tutte le persone scelte insieme; si offrono solo gli orari liberi per tutte. L'evento Google nasce sul calendario della prima persona (per priorità) e le altre sono invitate. Per ogni co-host c'è una riga "ombra" nel DB, così il vincolo anti doppia prenotazione vale anche per loro.
- **Host a scelta**: chi prenota sceglie prima la persona, poi l'orario.

Regole: negli eventi di team ogni persona deve avere il calendario collegato (senza, non riceve prenotazioni; in un evento collettivo, se ne manca una non si offre nulla). Gli eventi di gruppo (webinar) restano personali.

Messa online: la migrazione `0004` è solo additiva (tabelle e colonne nuove). Va lanciata dal workflow "Migrazioni database" **prima** di pubblicare il codice nuovo.

## Gestione da dashboard

Ogni collega, dopo il primo accesso, trova in `/dashboard`: **Disponibilità** (fasce per giorno, più fasce al giorno, fuso orario, eccezioni per data come ferie o orari speciali) ed **Eventi** (titolo, indirizzo, durata, buffer, preavviso, limite giornaliero, posti per i webinar, domande personalizzate, attivo/disattivo; c'è il pulsante per creare i tre eventi standard Imment). Il seed (`npm run db:seed`) serve solo allo sviluppo locale e si rifiuta di girare se `DATABASE_URL` è impostato.

## Messa online (Netlify + Supabase)

Prerequisiti e ordine consigliato:

1. **Segreti nuovi.** Un `.env.local` con segreti reali è finito nella cronologia di questo repository (pubblico). Prima di andare online: nuovo segreto del client Google (Google Cloud, Client, aggiungi segreto e disattiva il vecchio), nuovi `AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY`, `CRON_SECRET` (`openssl rand -base64 32` ciascuno). Meglio rendere il repository privato.
2. **Database Supabase.** Serve un progetto attivo (il piano gratuito ne consente 2 per account). In *Connect* prendi la stringa **Transaction pooler** (porta 6543, IPv4: la connessione diretta è solo IPv6 e dalle funzioni serverless non raggiunge il database).
3. **Secret del repository GitHub** (Settings, Secrets and variables, Actions): `DATABASE_URL` (stringa del punto 2), `APP_URL` (indirizzo pubblico, senza slash finale), `CRON_SECRET`.
4. **Migrazioni.** Actions, "Migrazioni database", Run workflow. Da rilanciare dopo ogni modifica dello schema.
5. **Netlify.** Add new project, importa il repository, branch principale. Variabili d'ambiente: `DATABASE_URL`, `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `TOKEN_ENCRYPTION_KEY`, `CRON_SECRET`, `APP_URL`, `ALLOWED_DOMAIN`, `ADMIN_EMAILS`. Il primo deploy va controllato: Next.js 16 con `cacheComponents` e `proxy.ts` è recente, verifica sulla anteprima che login, `/api/slots` e il cron rispondano.
6. **Google Cloud.** Aggiungi agli URI di reindirizzamento `{APP_URL}/api/auth/callback/google` e `{APP_URL}/api/google/callback`.
7. **Primo accesso.** Chi è in `ADMIN_EMAILS` diventa admin. Ogni collega fa login, collega il calendario (anche per ottenere il permesso di invio email), imposta orari ed eventi.
8. **Promemoria.** Il workflow `reminders.yml` gira solo dal branch predefinito: serve il merge su `main`. Chiama ogni 15 minuti `/api/cron/reminders` e tiene attivo il database.

Sviluppo locale: PGlite apre la cartella dati con un solo processo. Con `npm run dev` possono comparire errori "PGlite failed to initialize" da processi paralleli; con `npm run build && npm start` no.

## Email, annullamenti e promemoria

- Le email partono dalla casella Google dell'host (ambito `gmail.send`, aggiunto al collegamento calendario: chi aveva già collegato deve **ricollegare**). Senza Google collegato non partono email.
- Ospite: conferma (con link per annullare/riprogrammare, orari nel suo fuso), riprogrammazione, annullamento, promemoria. Host: avviso di nuova prenotazione, spostamento, annullamento.
- Google Calendar invia già il proprio invito con il link Meet; le email dell'app si aggiungono con il link di gestione.
- Le email non sono bloccanti: se Gmail non risponde la prenotazione resta valida.
- Annulla/riprogramma dal link `/b/{token}`. Riprogramma (solo 1:1) libera il vecchio slot, prenota il nuovo con tutte le verifiche e, se fallisce, ripristina il vecchio.
- Promemoria: `GET /api/cron/reminders` con `Authorization: Bearer $CRON_SECRET`, chiamato ogni 15 minuti da `.github/workflows/reminders.yml`. È idempotente (`reminder_sent_at`) e salta chi ha prenotato con meno di 24 ore di anticipo. Servono i secret `APP_URL` e `CRON_SECRET` nel repository GitHub.

## Prenotazione

`createBooking` (`src/lib/booking.ts`) rivalida lo slot col motore (compreso il calendario Google), poi scrive in una transazione.
Le doppie prenotazioni sono bloccate dal vincolo di esclusione del DB; nei webinar la riga dello slot è bloccata (`FOR UPDATE`) per non superare la capienza.
Se l'host ha collegato Google e la creazione dell'evento fallisce, la prenotazione viene annullata (fail-closed).
Anti-abuso: honeypot nel form e massimo 3 prenotazioni future attive per email per host.
Google invia da solo l'invito agli ospiti (con link Meet); le email personalizzate arrivano in fase 4.

## Configurazione Google

1. Progetto Google Cloud nell'organizzazione, API Calendar e Gmail abilitate, consenso **Interno**.
2. Client OAuth "Applicazione web" con redirect URI `{APP_URL}/api/auth/callback/google` (login) e `{APP_URL}/api/google/callback` (collegamento calendario).
3. Variabili: `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY`, `APP_URL` (vedi `.env.example`). Il segreto non va mai committato.
4. I refresh token sono cifrati a riposo (AES-256-GCM) con `TOKEN_ENCRYPTION_KEY`: se la chiave si perde, ogni host deve ricollegare il calendario.

## Motore di disponibilità

`src/lib/availability/engine.ts` è una funzione pura (nessun DB, nessuna rete) coperta da test:
fusi orari e ora legale (via `luxon`), buffer, preavviso, orizzonte, limite giornaliero,
eccezioni per data, webinar con posti rimasti. `load.ts` carica regole e impegni dal DB e,
se l'host ha collegato Google, gli impegni del calendario (`google.ts`, freeBusy).
Se Google non risponde l'API risponde 503: meglio nessuno slot che slot sovrapposti.

```
GET /api/slots?host={slug}&event={slug}&from=YYYY-MM-DD&to=YYYY-MM-DD   (date nel fuso dell'host, max 31 giorni)
```

Gli orari degli slot sono in UTC; la conversione nel fuso dell'ospite si fa nella pagina di prenotazione.

## Stack

Next.js 16 · TypeScript · Drizzle ORM · Postgres (Supabase in produzione, PGlite in locale) · Auth.js (Google) · Tailwind · Vitest

## Sviluppo locale

```bash
npm install
cp .env.example .env.local   # compila AUTH_SECRET (openssl rand -base64 32)
npm run db:seed              # crea il DB locale in .data/ con dati demo
npm run dev
npm test                     # vincoli del DB (doppie prenotazioni, webinar)
```

Senza `DATABASE_URL` il DB è PGlite su file, nessuna installazione richiesta.
Il login con Google richiede `AUTH_GOOGLE_ID` e `AUTH_GOOGLE_SECRET` (Google Cloud Console, redirect URI `http://localhost:3000/api/auth/callback/google`).

## Modello dati

- `users`: team Imment, `slug` per l'URL pubblico `/{slug}/{evento}`
- `availability_rules` / `availability_overrides`: orari settimanali ed eccezioni per data
- `event_types`: durata, buffer, preavviso, `kind` (`one_to_one` | `group`), `capacity`, campi custom
- `bookings`: lo **slot** occupato dall'host. Un vincolo di esclusione nel DB impedisce slot confermati sovrapposti per lo stesso host
- `attendees`: i partecipanti di uno slot (1 per le 1:1, fino a `capacity` per i webinar), con `manage_token` per annulla/riprogramma
- `calendar_connections`: token Google (da cifrare a riposo in fase 2)
