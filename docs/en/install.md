# Install

[Français](../installer.md)

One container, one volume (`/data`), **one single copy**. Two ports: 8080 for the browser, 9090 for health checks (never publish it).

## With Docker, in under 10 minutes

You need Docker with Compose. Without a directory, people sign in with a passkey.

```sh
git clone <repository address> fantomes && cd fantomes
cp .env.example .env
openssl rand -base64 32          # paste after "CLE=" in .env
docker compose up -d --build
docker compose logs app          # "Pour créer le premier administrateur, ouvrez…" (create the first administrator)
```

Open the link shown in the log (it works once), create your passkey, then invite the others from the interface.

Keep `CLE` somewhere else, for instance in your password manager: without it, the saved mailbox passwords are lost.

### For the rest of the household

The port only listens on the machine itself. Passkeys need `https` (or `localhost`): put an HTTPS server and a domain name in front. With Caddy, for instance:

```text
data.example.org {
  reverse_proxy 127.0.0.1:8080
}
```

Then set `URL_PUBLIQUE=https://data.example.org`. **Do it before creating the passkeys**: a passkey is tied to the domain name.

### Ready-made image

Tagged versions are published on `ghcr.io/<owner>/<repository>`, for amd64 and arm64, with provenance and a signature. Verify it, then use it:

```sh
cosign verify ghcr.io/<owner>/<repository>:0.1.1 \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp '^https://github.com/<owner>/<repository>/.github/workflows/image.yml@refs/tags/v'
IMAGE=ghcr.io/<owner>/<repository>:0.1.1 docker compose up -d --no-build
```

Write `IMAGE=…` in `.env` so you don't forget it.

### PostgreSQL (optional)

SQLite is enough for a household. Otherwise, in `.env`:

```sh
DB_MOT_DE_PASSE=aLongPasswordWithoutSymbols
DATABASE_URL=postgres://fantomes:aLongPasswordWithoutSymbols@postgres:5432/fantomes
```

then `docker compose --profile postgres up -d`. There is no automatic transfer from SQLite to PostgreSQL: choose at the start.

## With an OIDC directory

In your directory (Authentik, Keycloak, Authelia, Pocket ID…), create a confidential application:

- redirect address: `https://data.example.org/api/auth/callback/oidc`;
- scopes: `openid profile email`, plus `groups` if the directory offers it.

Then in `.env`:

```sh
OIDC_EMETTEUR=https://login.example.org/
OIDC_CLIENT_ID=...
OIDC_CLIENT_SECRET=...
OIDC_GROUPES=family            # "*": any account in the directory
OIDC_GROUPES_ADMIN=admins
```

Without a session, the service goes straight to the directory: someone already signed in elsewhere enters without doing anything. This also avoids a double sign-in behind a gateway such as Cloudflare Access, if it uses the same directory.

Removing someone from the groups closes the door at their next sign-in: their agents are then cut off and their confirmed letters wait for a new approval. If they never try to come back, their agents and letters stop 30 days after their last sign-in. **For an immediate effect, also suspend their account**, on the "Administration" page: the directory never lifts a suspension.

## Kubernetes

[`deploiement/base`](../../deploiement/base) holds the service; [`deploiement/exemple`](../../deploiement/exemple) shows what to add. Copy the example outside this repository, point `resources` at the base (preferably a precise tag), then adapt: address, image, namespaces allowed by the NetworkPolicy.

```sh
kubectl create namespace fantomes
kubectl -n fantomes create secret generic fantomes --from-literal=CLE="$(openssl rand -base64 32)"
kubectl apply -k my-install/
kubectl -n fantomes logs deployment/fantomes     # the first administrator's link
```

- One replica only, `Recreate` strategy: do not raise it.
- The NetworkPolicy only lets traffic out to the Internet (ports 443, 465, 587, 993). For a service on your own network, see `reseau-interne.yaml`.
- DNS egress targets `kube-system` and ingress comes from the `ingress` and `monitoring` namespaces: adapt to your cluster.

## Choose your sender

| | Personal mailbox (`boite_personnelle`, default) | Shared address (`expediteur_unique`) |
| --- | --- | --- |
| Who writes | each person, from their own address | the service, on the person's behalf |
| To set up | each person links their mailbox in the interface (app password) | `EXPEDITEUR`, `MANDATAIRE`, `SMTP_*`, `IMAP_HOTE` |
| Pros | nothing to host, companies recognise the address | personal mailboxes stay out of the service |
| Cons | the service keeps a mailbox password, encrypted | a company may doubt the identity; replies land in the shared mailbox |

Accepted ports: SMTP 465 or 587, IMAP 993, always encrypted.

For the shared address:

- each letter carries an **authorisation**: the person allows `MANDATAIRE` (your name, or your association's) to write on their behalf, and gives it by confirming the letter. [The CNIL asks](https://www.cnil.fr/fr/professionnels-comment-repondre-une-demande-de-droit-dacces) that it state its purpose, who gives it and who receives it. A company may still check the person's identity;
- the mailbox must accept sub-addresses (`requests+REF@example.org`): that is how a reply finds its request;
- `SMTP_UTILISATEUR` and `SMTP_MOT_DE_PASSE` are also used to read the mailbox;
- **check your provider's terms in writing**: many forbid automated sending or sending for third parties, and close the account;
- publish **SPF**, **DKIM** and **DMARC** for the domain, or the letters end up in spam (start with `p=none`, read the reports, then tighten).

The service sticks to 20 letters per person and 200 in total per 24 hours (`PLAFOND`, `PLAFOND_GLOBAL`). Keep them low with a new address.

## Back up

A backup holds personal data: encrypt it and limit who reads it. **Keep `CLE` elsewhere.**

### SQLite, while running

```sh
docker compose exec app node dist/commandes.js sauvegarder /data/copie.db
docker compose cp app:/data/copie.db ./fantomes-copie.db
docker compose exec app rm /data/copie.db
```

On Kubernetes (`kubectl cp` needs a pod name, not the deployment's):

```sh
kubectl -n fantomes exec deployment/fantomes -- node dist/commandes.js sauvegarder /data/copie.db
pod=$(kubectl -n fantomes get pod -l app.kubernetes.io/name=fantomes -o jsonpath='{.items[0].metadata.name}')
kubectl -n fantomes cp "$pod:/data/copie.db" ./fantomes-copie.db
kubectl -n fantomes exec deployment/fantomes -- rm /data/copie.db
```

### PostgreSQL

```sh
docker compose exec -T postgres pg_dump -U fantomes -Fc fantomes > fantomes.dump
```

## Restore

You need the backup **and the same `CLE`** (on a new machine: the same `.env`, including `URL_PUBLIQUE`, which passkeys are tied to). With another `CLE`, sessions close, everyone has to link their mailbox again and confirmed letters wait for a new approval.

With the service stopped. **Never restore the `/data/repere` file along with the database**: it counts the sends outside the database. So that nothing is sent twice, sending is paused after a restore: each person checks what really went out (the review page), marks the letters that already went with "I found it in my Sent folder", then resumes.

### SQLite

```sh
docker compose stop app
docker compose run --rm -T --no-deps --entrypoint sh app -c 'rm -f /data/copie.db; cat > /data/copie.db' < fantomes-copie.db
docker compose run --rm --no-deps --entrypoint node app dist/commandes.js restaurer /data/copie.db
docker compose up -d
```

(`docker compose cp` won't do to put the file in: the service couldn't read it.) The old database is kept in `/data/service.db.avant`. Once all is well:

```sh
docker compose exec app sh -c 'rm -f /data/service.db.avant* /data/copie.db'
```

Then check: the page opens, your requests are there, and the mailbox is still linked.

On Kubernetes, put your image in `deploiement/exemple/restauration.yaml`, then (a GitOps tool must first stop re-syncing, or it restarts the service):

```sh
pod=$(kubectl -n fantomes get pod -l app.kubernetes.io/name=fantomes -o jsonpath='{.items[0].metadata.name}')
kubectl -n fantomes cp ./fantomes-copie.db "$pod:/data/copie.db"
kubectl -n fantomes scale deployment fantomes --replicas=0
kubectl -n fantomes wait --for=delete "pod/$pod" --timeout=2m
kubectl -n fantomes apply -f restauration.yaml
kubectl -n fantomes wait --for=condition=complete job/fantomes-restauration --timeout=2m
kubectl -n fantomes logs job/fantomes-restauration     # "Base restaurée." (database restored)
kubectl -n fantomes delete job fantomes-restauration
kubectl -n fantomes scale deployment fantomes --replicas=1
```

### PostgreSQL

On a new machine, `repere` knows nothing of past sends: also force the review (below) before restarting.

```sh
docker compose stop app
docker compose exec -T postgres pg_restore -U fantomes -d fantomes --clean --if-exists --single-transaction < fantomes.dump
docker compose up -d
```

### If the whole volume was rolled back

After a volume snapshot, `repere` went back along with the database and can no longer see anything. Before starting, force the review:

```sh
docker compose run --rm --no-deps --entrypoint sh app -c 'echo 1000000000 > /data/repere'
```

Do this too if you put the database file back by hand, without the `restaurer` command. On Kubernetes, with the deployment still at zero, run the same Job with `command: [sh, -c, 'echo 1000000000 > /data/repere']`.

## Update

1. Back up.
2. `git pull && docker compose up -d --build`, or change the image tag then `docker compose up -d --no-build`. On Kubernetes: `newTag`, then `kubectl apply -k`.

The database upgrades itself at start-up. There is no way back: to return to the old version, restore the backup.

## What leaves the service

Mail (SMTP, IMAP), the directory if there is one, and at most once a day the public list of breaches from Have I Been Pwned, when someone has declared an online account. Nothing about the person is sent there.

## Personal agents

Optional, with `MCP_ACTIF=1`: see [agents.md](agents.md).
