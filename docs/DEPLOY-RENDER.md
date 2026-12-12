# Deploy a free review copy (Render + Neon)

This puts a **review copy** of VisaPath online for testers. It is not a production setup.

| Piece | Host | Free-plan limits |
|---|---|---|
| Website (Next.js) | Render web service `visapath-web` | Sleeps after 15 min idle; first visit after that takes about a minute |
| API (NestJS) | Render web service `visapath-api` | Same |
| Postgres | Neon | 0.5 GB, no expiry; pauses when idle and wakes in about a second |
| Redis | not used | Rate limits are kept in memory (one API instance) |

**Review mode** (`REVIEW_MODE=true`, `NEXT_PUBLIC_REVIEW_MODE=true`):
- AI chat uses scripted demo replies (no Anthropic account, no cost).
- The encryption master key is derived from a secret Render generates (`REVIEW_SECRET`), not a KMS.
- Document upload is refused, because there is no virus scanner. The upload tab is hidden.
- Every page shows a banner: review copy, use made-up data only. Search engines are told not to index it.
- The staff console stays off (no single sign-on configured).
- All other production checks still apply: HTTPS, secure cookies, row-level security, the runtime database
  role cannot bypass row-level security, origin checks and rate limits.

## 1. Push the code to GitHub

Create an empty **private** repository on github.com (no README), then in the project folder:

```sh
git remote add origin https://github.com/<you>/visapath.git
git push -u origin master
```

## 2. Create the database on Neon

1. Sign up at neon.tech and create a project. Pick region **AWS US East (N. Virginia)**. Postgres 16, 17 or 18 all work (tested).
2. On the project dashboard, open **Connect**. Turn **Connection pooling off** (the app needs a direct connection).
3. Copy the connection string. It looks like
   `postgresql://neondb_owner:...@ep-xxxx.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require`.

Keep it private: it is the database owner's password.

## 3. Create the services on Render

1. Sign up at render.com and connect your GitHub account.
2. **New → Blueprint**, pick the repository. Render reads `render.yaml` and shows two services.
3. It asks for three values:

   | Setting | Service | Value |
   |---|---|---|
   | `DATABASE_URL_MIGRATOR` | visapath-api | the Neon connection string from step 2 |
   | `APP_PUBLIC_URL` | visapath-api | `https://visapath-web.onrender.com` |
   | `API_ORIGIN` | visapath-web | `https://visapath-api.onrender.com` |

4. Click **Apply**. The first build takes about 5 minutes.

On startup the API applies the database migrations, publishes ruleset 1.1.0 and creates the database login it
runs as. Its log shows `Applied 3 migration(s).` and `REVIEW MODE: ...`.

## 4. Fix the URLs if Render renamed a service

If `visapath-web` or `visapath-api` was taken, Render adds a suffix (for example
`visapath-web-a1b2.onrender.com`). Check each service's URL at the top of its page. If either differs:

1. visapath-api → **Environment**: set `APP_PUBLIC_URL` to the real website URL.
2. visapath-web → **Environment**: set `API_ORIGIN` to the real API URL.
3. Save. Render redeploys both (the website must be rebuilt, because the API address is read at build time).

## 5. Check it

- `https://<api>/readyz` returns `{"status":"ready","rulesetVersion":"1.1.0"}`.
- `https://<web>/en` shows the dark review banner at the top.
- Choose a goal, accept, open **Chat with AI assistant**, turn on AI help and send:
  *I am Egyptian, master's in Computer Science in Egypt, June 2019, job offer from a US company.*

Share only the website URL with reviewers. If they see "Too many requests" while several people test at once,
the client IP is not being read correctly behind Render's proxies: change `TRUST_PROXY` on visapath-api
(try `3`, then `1`) and redeploy.

## Taking it down

Delete the two services on Render and the project on Neon. Reviewers' data lives only in the Neon database
(encrypted), and is deleted with it.
