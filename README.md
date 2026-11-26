# Imment Calendario

Strumento interno di prenotazione appuntamenti per il team Imment (alternativa a Calendly, costo zero).

## Stato

**Fase 1 completata**: fondamenta, modello dati, login Google ristretto al dominio.
Prossima: fase 2, motore di disponibilità (slot, fusi orari, buffer, conflitti con Google Calendar).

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
