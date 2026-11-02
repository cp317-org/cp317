# Deployment and Gemini handoff

Prepared November 1, 2026. This is repository configuration and a deployment checklist, not evidence of a live AWS environment.

## Message for the deployment teammate

> The frontend output folder is `frontend/dist`. Run `npm ci` and `npm run build` from the repository root; Vite creates the folder, so it does not need to be committed. The root `amplify.yml` has the build settings. Select `frontend` as the Amplify monorepo app root. Use the reviewed branch containing the latest `develop` and deployment fixes: `main` and `aws-deployment-test` still point to the old scaffold as of November 1. Amplify hosts the frontend only; we also need an HTTPS Django API and persistent PostgreSQL before sign-in and cloud saving will work.

## Amplify settings

| Setting | Value |
| --- | --- |
| Repository | `cp317-org/cp317` |
| Monorepo app root | `frontend` |
| Build working directory | Repository root (`buildPath: /`) |
| Node.js | 24, matching `.nvmrc` |
| Install command | `npm ci` |
| Build command | `npm run build` |
| Artifact/output directory | `frontend/dist`, relative to the build working directory |
| Files to publish | `**/*` |
| Public API base | `/api` (the application's default) |

The root `amplify.yml` contains these settings. For an already-created Amplify app, confirm `AMPLIFY_MONOREPO_APP_ROOT=frontend` in its environment settings. AWS requires that value to match `appRoot`. See [AWS monorepo build configuration](https://docs.aws.amazon.com/amplify/latest/userguide/monorepo-configuration.html).

After a local build, `frontend/dist/index.html` and `frontend/dist/assets/` should exist. The artifact is the **contents of `frontend/dist`**, not the source folder or the entire repository. Do not upload `.env` or backend files as frontend assets.

## Recommended sprint hosting

First inventory the teammate's AWS account and existing resources; do not replace a working deployment based only on the repository. If nothing exists yet, a practical small staging setup is **one Lightsail Linux instance with production Docker Compose**: Caddy serves the built frontend and proxies `/api/` to Django/Gunicorn; PostgreSQL uses a persistent volume on the private Docker network. One HTTPS domain preserves the current authentication design. This production Compose configuration is not yet implemented; `compose.yaml` remains development-only.

Lightsail offers bundled instance plans; Caddy can manage HTTPS after DNS, reachable ports 80/443, and persistent certificate storage are configured. The team would own patching, monitoring, database backups copied off the VM, and a demonstrated restore. One VM is a single point of failure, so this is a staging/small-pilot choice. For longer-lived production, use managed PostgreSQL with backups and appropriate availability. See [Lightsail plans](https://aws.amazon.com/lightsail/pricing/), [Caddy HTTPS](https://caddyserver.com/docs/automatic-https), and [Lightsail database availability](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-high-availability-databases.html).

If Amplify is already underway, keep its frontend deployment and provision the backend separately. Avoid selecting extra services before checking the existing account: for example, App Runner connecting to private RDS through a VPC connector also needs an outbound route for Gemini. See [App Runner VPC networking](https://docs.aws.amazon.com/apprunner/latest/dg/network-vpc.html).

## API connection and backend

Prefer one public HTTPS origin with the frontend at `/` and Django at `/api/`. The existing client uses session cookies and reads the CSRF cookie from the page's origin. Setting `VITE_API_BASE_URL` to an unrelated backend domain is not a complete cross-origin authentication setup.

If the team keeps Amplify, create a 200 reverse-proxy rewrite after the HTTPS backend exists:

| Source | Target | Type |
| --- | --- | --- |
| `/api/<*>` | `https://YOUR-BACKEND-HOST/api/<*>` | `200 (Rewrite)` |

Replace the target with the actual backend hostname. Put the API rule before any SPA fallback, and confirm errors return API JSON rather than `index.html`. AWS requires HTTPS reverse-proxy targets. Verify cookies, CSRF, POST/PATCH, and long AI responses through the deployed route; a successful static build does not establish this integration. See [AWS rewrite examples](https://docs.aws.amazon.com/amplify/latest/userguide/redirect-rewrite-examples.html).

Keep authenticated API responses uncached. AWS documents a zero-second default for reverse proxies; do not apply a positive cache override to `/api/*`. See [AWS cache behavior](https://docs.aws.amazon.com/amplify/latest/userguide/caching.html).

Before exposing Django:

- Use a production WSGI/ASGI server; the current Compose `runserver` command is for development.
- Set `DJANGO_DEBUG=false`, a unique `DJANGO_SECRET_KEY`, exact `DJANGO_ALLOWED_HOSTS`, and the frontend's HTTPS origin in `DJANGO_CSRF_TRUSTED_ORIGINS`. Configure trusted proxy headers only for a proxy that strips/sets them correctly.
- Configure private PostgreSQL connectivity, production credentials, durable storage, and migrations. Do not publish the database port to the internet.
- Create an admin explicitly with `python manage.py createsuperuser`. Reset any `admin` account created by the previous startup hook; removing the hook does not change existing database accounts.
- Serve collected Django static files if using the admin. Set request limits/timeouts based on measured Gemini calls; the team removed premature browser timeouts.
- Run `python manage.py check --deploy` with the real deployment settings. Multi-worker instances need a shared throttle cache; current rate limits use local memory.
- Verify a database backup restore and an application rollback before relying on the environment for submitted work.

These requirements follow the [Django deployment checklist](https://docs.djangoproject.com/en/5.2/howto/deployment/checklist/). No backend hosting service has been selected or provisioned by this change.

## Gemini configuration

The key belongs to the Django backend. For local development, edit the ignored **repository-root `.env`**, beside `compose.yaml`, and fill both existing entries:

```dotenv
GEMINI_API_KEY=<your private key>
GEMINI_MODEL=<a text-generation model ID available to your key>
```

Select an available model in [Google's model list](https://ai.google.dev/gemini-api/docs/models) or AI Studio. The backend deliberately requires both values; a key alone will still report that AI is not configured. Never commit the key, paste it into issue comments, or place it in `VITE_*`, frontend source, or Amplify frontend build variables. See [Google's key guidance](https://ai.google.dev/gemini-api/docs/api-key).

Restart with the new environment:

```sh
docker compose up -d --force-recreate backend
```

In AWS, inject the same two variables into the **backend runtime**, using that service's secret integration. Prefer Secrets Manager or Parameter Store SecureString with least-privilege access for a managed deployment. A server-only `.env` outside Git, owned by the deployment user with mode `0600`, is a limited staging option without managed rotation or access auditing. Keep development and deployed credentials separate. Do not assume a teammate's working local key is present in a deployed service. See [AWS secret-management practices](https://docs.aws.amazon.com/secretsmanager/latest/userguide/best-practices.html).

Use a short, non-sensitive study note for verification: sign in, save the note, request an explanation and follow-up, generate a quiz, save it, then sign out and back in to reopen both note and quiz. Confirm a second user cannot access them. Check relevance and quiz answers manually. A passing mocked provider test is not a real Gemini test.

## Release evidence still needed

- Identify the AWS account, region, app/service names, current branch, and live URL with the deployment teammate. GitHub currently has no deployment records or configured environments; this does not prove that no AWS resources exist.
- Publish the reviewed frontend/backend changes and verify the live app has sign-in rather than browser-demo controls.
- Complete the real Gemini journey above and verify persistence after a deployed restart/redeployment.
- Attach results/screenshots to stories #4–8, address issues #9 and #11, and update the sprint workbook from evidence.
