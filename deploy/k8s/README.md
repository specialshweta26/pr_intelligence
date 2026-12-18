# Running Agilitas on Kubernetes

Three pieces, one image (built from the `Dockerfile` at the top of the repository):

| Piece | What it does | Manifest |
|---|---|---|
| Migrations | Brings the database tables up to date, once per release, before the rest starts | `migrate-job.yaml` |
| Web | Serves the app. Only adds refresh jobs to the queue (`WORKER=external`) | `web.yaml` |
| Worker | Takes refresh jobs off the queue: collects, then analyses. Runs the 15-minute schedule | `worker.yaml` |
| Backups | A nightly `pg_dump` sent off the cluster to S3-compatible storage | `backup-cronjob.yaml` |

The queue lives in the database (pg-boss, schema `pgboss`), so no other service is needed.

## Before the first deploy

1. A hosted Postgres 15 or newer (for example Neon, Supabase, AWS RDS, Google Cloud SQL or Azure Database).
   Put its address in the `agilitas-secrets` secret as `DATABASE_URL`, with `?sslmode=require` when the provider asks for it.
2. Copy `secrets.example.yaml`, fill in the values outside the repository, and apply it. Never commit the filled copy.
3. Build and push the image, then set its name in the three manifests (`image:`).

## Each release

```bash
kubectl apply -f deploy/k8s/namespace.yaml
kubectl -n agilitas delete job agilitas-migrate --ignore-not-found
kubectl -n agilitas apply -f deploy/k8s/migrate-job.yaml
kubectl -n agilitas wait --for=condition=complete job/agilitas-migrate --timeout=10m
kubectl -n agilitas apply -f deploy/k8s/web.yaml -f deploy/k8s/worker.yaml -f deploy/k8s/backup-cronjob.yaml
```

The web app and worker start with `MIGRATIONS=versioned`: they check the migrations and refuse to start if one is missing,
instead of changing tables themselves. To change a table, add the next numbered migration in `lib/db/migrate.ts`.

## Notes

- Keep **one worker replica**. It refreshes one brand at a time on purpose, so the free news sources are not asked twice at once.
  The queue would stop two workers from refreshing the same brand, but two brands at once would double the load on those sources.
- The web app can have more replicas.
- A worker being stopped finishes the job in hand (up to 60 seconds) and the queue gives an unfinished job to the next worker.
- The data health page (menu: Setup → Data health) shows the worker's last check-in, the queue and every refresh.
