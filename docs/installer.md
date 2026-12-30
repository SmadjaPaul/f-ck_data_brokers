# Installer

[English](en/install.md)

Un seul conteneur, un seul volume (`/data`), **une seule copie**. Deux ports : 8080 pour le navigateur, 9090 pour la santé (à ne jamais publier).

## Avec Docker, en moins de 10 minutes

Il faut Docker avec Compose. Sans annuaire, on se connecte avec une clé d'accès (passkey).

```sh
git clone <adresse du dépôt> fantomes && cd fantomes
cp .env.example .env
openssl rand -base64 32          # à coller après « CLE= » dans .env
docker compose up -d --build
docker compose logs app          # « Pour créer le premier administrateur, ouvrez… »
```

Ouvrez le lien affiché dans le journal (il ne sert qu'une fois), créez votre clé d'accès, puis invitez les autres depuis l'interface.

Gardez `CLE` à part, par exemple dans votre gestionnaire de mots de passe : sans elle, les mots de passe de messagerie enregistrés sont perdus.

### Pour le reste de la maison

Le port n'écoute que sur la machine elle-même. Les clés d'accès demandent `https` (ou `localhost`) : mettez devant un serveur HTTPS et un nom de domaine. Avec Caddy, par exemple :

```text
donnees.example.org {
  reverse_proxy 127.0.0.1:8080
}
```

Posez alors `URL_PUBLIQUE=https://donnees.example.org`. **Faites-le avant de créer les clés d'accès** : une clé est liée au nom de domaine.

### Image toute faite

Une version étiquetée est publiée sur `ghcr.io/<propriétaire>/<dépôt>`, pour amd64 et arm64, avec sa provenance et une signature. Vérifiez-la, puis utilisez-la :

```sh
cosign verify ghcr.io/<propriétaire>/<dépôt>:0.1.1 \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp '^https://github.com/<propriétaire>/<dépôt>/.github/workflows/image.yml@refs/tags/v'
IMAGE=ghcr.io/<propriétaire>/<dépôt>:0.1.1 docker compose up -d --no-build
```

Écrivez `IMAGE=…` dans `.env` pour ne pas l'oublier.

### PostgreSQL (facultatif)

SQLite suffit pour une maison. Sinon, dans `.env` :

```sh
DB_MOT_DE_PASSE=motDePasseLongSansSymboles
DATABASE_URL=postgres://fantomes:motDePasseLongSansSymboles@postgres:5432/fantomes
```

puis `docker compose --profile postgres up -d`. Il n'y a pas de transfert automatique d'une base SQLite vers PostgreSQL : choisissez au départ.

## Avec un annuaire OIDC

Chez votre annuaire (Authentik, Keycloak, Authelia, Pocket ID…), créez une application confidentielle :

- adresse de retour : `https://donnees.example.org/api/auth/callback/oidc` ;
- portées : `openid profile email`, et `groups` si l'annuaire la propose.

Puis dans `.env` :

```sh
OIDC_EMETTEUR=https://connexion.example.org/
OIDC_CLIENT_ID=...
OIDC_CLIENT_SECRET=...
OIDC_GROUPES=famille            # « * » : tout compte de l'annuaire
OIDC_GROUPES_ADMIN=admins
```

Sans session, le service envoie droit à l'annuaire : une personne déjà connectée ailleurs entre sans rien faire. C'est aussi ce qui évite une double connexion derrière un portail comme Cloudflare Access, s'il utilise le même annuaire.

Retirer quelqu'un des groupes ferme sa porte à la prochaine connexion : ses agents sont alors coupés et ses lettres confirmées attendent un nouvel accord. S'il n'essaie pas de revenir, ses agents et ses envois s'arrêtent 30 jours après sa dernière connexion. **Pour un effet immédiat, suspendez aussi son compte**, page « Administration » : l'annuaire ne lève jamais une suspension.

## Kubernetes

[`deploiement/base`](../deploiement/base) contient le service ; [`deploiement/exemple`](../deploiement/exemple) montre quoi ajouter. Copiez l'exemple hors de ce dépôt, faites pointer `resources` vers la base (de préférence une étiquette précise), puis adaptez : adresse, image, espaces de noms autorisés par la NetworkPolicy.

```sh
kubectl create namespace fantomes
kubectl -n fantomes create secret generic fantomes --from-literal=CLE="$(openssl rand -base64 32)"
kubectl apply -k mon-installation/
kubectl -n fantomes logs deployment/fantomes     # le lien du premier administrateur
```

- Une seule réplique, stratégie `Recreate` : ne l'augmentez pas.
- La NetworkPolicy ne laisse sortir que vers Internet (ports 443, 465, 587, 993). Pour un service chez vous, voyez `reseau-interne.yaml`.
- La sortie DNS vise `kube-system` et l'entrée les espaces `ingress` et `monitoring` : à adapter à votre cluster.

## Choisir son expéditeur

| | Boîte personnelle (`boite_personnelle`, par défaut) | Adresse commune (`expediteur_unique`) |
| --- | --- | --- |
| Qui écrit | chacun, de sa propre adresse | le service, au nom de la personne |
| À régler | chacun relie sa messagerie dans l'interface (mot de passe d'application) | `EXPEDITEUR`, `MANDATAIRE`, `SMTP_*`, `IMAP_HOTE` |
| Pour | rien à héberger, adresse reconnue par les sociétés | les boîtes personnelles restent hors du service |
| Contre | le service garde un mot de passe de messagerie, chiffré | une société peut douter de l'identité ; les réponses arrivent dans la boîte commune |

Ports acceptés : SMTP 465 ou 587, IMAP 993, toujours chiffrés.

Pour l'adresse commune :

- chaque lettre porte un **mandat** : la personne autorise `MANDATAIRE` (votre nom, ou celui de votre association) à écrire en son nom, et le donne en confirmant la lettre. [La CNIL demande](https://www.cnil.fr/fr/professionnels-comment-repondre-une-demande-de-droit-dacces) que le mandat dise son objet, qui le donne et qui le reçoit. Une société peut quand même vérifier l'identité de la personne ;
- la boîte doit accepter les sous-adresses (`demandes+REF@example.org`) : c'est ainsi qu'une réponse retrouve sa demande ;
- `SMTP_UTILISATEUR` et `SMTP_MOT_DE_PASSE` servent aussi à lire la boîte ;
- **vérifiez par écrit les conditions de votre fournisseur** : beaucoup d'offres interdisent l'envoi automatisé ou pour le compte de tiers, et ferment le compte ;
- publiez **SPF**, **DKIM** et **DMARC** pour le domaine, sinon les lettres finissent dans les indésirables (commencez par `p=none`, lisez les rapports, puis durcissez).

Le service s'en tient à 20 lettres par personne et 200 au total par 24 heures (`PLAFOND`, `PLAFOND_GLOBAL`). Gardez-les bas avec une adresse neuve.

## Sauvegarder

Une sauvegarde contient des données personnelles : chiffrez-la et limitez qui la lit. **Gardez `CLE` ailleurs.**

### SQLite, à chaud

```sh
docker compose exec app node dist/commandes.js sauvegarder /data/copie.db
docker compose cp app:/data/copie.db ./fantomes-copie.db
docker compose exec app rm /data/copie.db
```

Sur Kubernetes (`kubectl cp` veut le nom d'un pod, pas celui du déploiement) :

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

## Restaurer

Il vous faut la sauvegarde **et la même `CLE`** (sur une machine neuve : le même `.env`, dont `URL_PUBLIQUE`, à laquelle les clés d'accès sont liées). Avec une autre `CLE`, les sessions se ferment, chacun doit relier à nouveau sa messagerie et les lettres confirmées attendent un nouvel accord.

Service arrêté. **Ne restaurez jamais le fichier `/data/repere` avec la base** : il compte les envois hors de la base. Pour que rien ne parte deux fois, les envois sont en pause après une restauration : chacun vérifie ce qui est vraiment parti (page « Relire mes envois »), note « Je l'ai trouvée dans mes envoyés » pour les lettres déjà parties, puis reprend.

### SQLite

```sh
docker compose stop app
docker compose run --rm -T --no-deps --entrypoint sh app -c 'rm -f /data/copie.db; cat > /data/copie.db' < fantomes-copie.db
docker compose run --rm --no-deps --entrypoint node app dist/commandes.js restaurer /data/copie.db
docker compose up -d
```

(`docker compose cp` ne convient pas pour déposer le fichier : il resterait illisible pour le service.) L'ancienne base est gardée dans `/data/service.db.avant`. Quand tout va bien :

```sh
docker compose exec app sh -c 'rm -f /data/service.db.avant* /data/copie.db'
```

Vérifiez alors : la page s'ouvre, vos demandes y sont, et la messagerie est toujours reliée.

Sur Kubernetes, mettez dans `deploiement/exemple/restauration.yaml` votre image, puis (un outil GitOps doit d'abord cesser de resynchroniser, sinon il relance le service) :

```sh
pod=$(kubectl -n fantomes get pod -l app.kubernetes.io/name=fantomes -o jsonpath='{.items[0].metadata.name}')
kubectl -n fantomes cp ./fantomes-copie.db "$pod:/data/copie.db"
kubectl -n fantomes scale deployment fantomes --replicas=0
kubectl -n fantomes wait --for=delete "pod/$pod" --timeout=2m
kubectl -n fantomes apply -f restauration.yaml
kubectl -n fantomes wait --for=condition=complete job/fantomes-restauration --timeout=2m
kubectl -n fantomes logs job/fantomes-restauration     # « Base restaurée. »
kubectl -n fantomes delete job fantomes-restauration
kubectl -n fantomes scale deployment fantomes --replicas=1
```

### PostgreSQL

Sur une machine neuve, `repere` ne sait rien des envois passés : forcez aussi la relecture (ci-dessous) avant de redémarrer.

```sh
docker compose stop app
docker compose exec -T postgres pg_restore -U fantomes -d fantomes --clean --if-exists --single-transaction < fantomes.dump
docker compose up -d
```

### Si tout le volume a été remis en arrière

Après un instantané de volume, `repere` a reculé avec la base et ne peut plus rien voir. Avant de démarrer, forcez la relecture :

```sh
docker compose run --rm --no-deps --entrypoint sh app -c 'echo 1000000000 > /data/repere'
```

Faites-le aussi si vous avez remis le fichier de la base à la main, sans la commande `restaurer`. Sur Kubernetes, le déploiement restant à zéro, lancez le même Job avec `command: [sh, -c, 'echo 1000000000 > /data/repere']`.

## Mettre à jour

1. Sauvegardez.
2. `git pull && docker compose up -d --build`, ou changez l'étiquette de l'image puis `docker compose up -d --no-build`. Sur Kubernetes : `newTag`, puis `kubectl apply -k`.

La base se met à niveau au démarrage. Il n'y a pas de retour en arrière : pour revenir à l'ancienne version, restaurez la sauvegarde.

## Ce qui sort du service

Le courrier (SMTP, IMAP), l'annuaire s'il y en a un, et une fois par jour au plus la liste publique des fuites de Have I Been Pwned, quand quelqu'un a déclaré un compte en ligne. Rien sur la personne n'y est envoyé.

## Agents personnels

Facultatif, avec `MCP_ACTIF=1` : voir [agents.md](agents.md).
