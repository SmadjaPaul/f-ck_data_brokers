# Service familial

Un service à héberger chez soi, autour du moteur de ce dépôt. Chaque personne de la famille a son espace : elle demande aux courtiers d'effacer ses données, suit les réponses et surveille ce qui est public ou a fuité.

- [Audit du moteur](audit.md)
- [Radar : sources et règles](radar.md)
- [Face à une société récalcitrante](societes-recalcitrantes.md)
- [Espace témoin : tester les sociétés](temoin.md)
- [Les fiches par courtier](fiches-courtiers.md)
- [Renouvellement depuis Bitwarden : proposition](renouvellement.md)
- [Connecteur MCP : menaces et limites](connecteur-mcp.md)
- [Couper les fils : pivots et alias](pivots.md)

## Comment ça marche

```text
navigateur ─┐                          ┌─ dossier de A : état du moteur, réglages, journal
            ├─ OIDC ─ service ─ verrou ┤
agent (MCP) ┘            │             └─ dossier de B
                         └─ un processus du moteur par action, avec le seul dossier de la personne
```

1. La personne se connecte, remplit ses informations et relie sa messagerie.
2. Le service prépare les lettres. Rien ne part.
3. Elle relit et confirme dans l'interface web. L'accord porte sur le texte et le destinataire exacts : si l'un change, il tombe.
4. Le service envoie, au plus 20 lettres par 24 heures, puis lit les réponses.
5. Sans réponse après un mois, il relance. Ensuite, il prépare le texte d'une plainte à la CNIL, que la personne dépose elle-même.

Une société refuse, se tait ou dit « c'est fait » sans rien préciser ? Voir [la marche à suivre](societes-recalcitrantes.md).

Un agent a les mêmes outils par MCP, sauf les décisions : confirmer, relier une messagerie, trier, décider, régler, supprimer.

## Installer

```sh
docker build -f service/Dockerfile -t famille .
```

L'image tourne sans root (10001), avec un disque en lecture seule et un seul volume, `/data`. Exemple Kubernetes : `service/deploiement/exemple`. **Copiez-le hors de ce dépôt public** avant d'y mettre vos réglages.

Dans votre annuaire OIDC : client confidentiel, code d'autorisation avec PKCE, adresse de retour `https://VOTRE-ADRESSE/retour`.

| Variable | Rôle |
| --- | --- |
| `FAMILLE_URL` | adresse publique, en https |
| `FAMILLE_CLE` | secret : clé qui chiffre les mots de passe de messagerie. `openssl rand -base64 32 \| tr '+/' '-_'`. Pour en changer : `nouvelle,ancienne` |
| `OIDC_EMETTEUR`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | connexion ; le dernier est secret |
| `OIDC_GROUPES` ou `OIDC_COURRIELS` | qui peut entrer, séparés par des virgules. `OIDC_OUVERT=1` accepte tous les comptes |
| `OIDC_PORTEES` | `openid email profile` par défaut |
| `MCP_AUDIENCE` | facultatif : accepte aussi au MCP les jetons de votre annuaire portant cette audience. Vide par défaut |
| `MCP_RETOURS` | facultatif : adresses de retour d'autres agents, en https, séparées par des virgules |
| `PLAFOND_MAX` | plafond quotidien le plus haut qu'une personne puisse choisir (50) |
| `SERVICE_SMTP_HOTE`, `_PORT`, `_SECURITE`, `_UTILISATEUR`, `_MOT_DE_PASSE`, `_EXPEDITEUR` | facultatif : boîte du service, pour les codes de preuve du radar |
| `MESSAGERIE_PRIVEE=1`, `MESSAGERIE_CA` | facultatif : autorise un serveur de messagerie sur le réseau local, avec son autorité |
| `HIBP_CLE` | facultatif, secret : ajoute Have I Been Pwned |
| `ALIAS_NOM`, `ALIAS_URL` | facultatif : le service d'alias proposé à qui a son adresse sur le domaine de la famille (voir [les fils](pivots.md)) |
| `RADAR_DEMO=1` | radar avec des données inventées, pour essayer |
| `PLANIFICATEUR=0` | coupe les tâches planifiées |
| `FAMILLE_DONNEES`, `PORT`, `PORT_INTERNE`, `HOTE` | `/data`, 8080, 9090, toutes les interfaces |

Le port 9090 sert `/healthz`, `/readyz` et `/metrics`. Il ne contient aucune donnée personnelle, mais ne doit pas être public.

**Une seule copie du service.** Les verrous vivent dans un processus.

**Sauvegarde.** Arrêtez le service, copiez `/data`, gardez `FAMILLE_CLE` ailleurs. Après une restauration, relisez les envois récents : le service a oublié ce qui est parti depuis la copie.

## Relier un agent

Adresse à donner à l'agent : `https://VOTRE-ADRESSE/mcp`. Aucun jeton à copier : l'agent ouvre une page du service, la personne se connecte et dit oui.

**claude.ai, application de bureau et mobile.** Dans « Connecteurs », « Ajouter un connecteur personnalisé », collez l'adresse, puis validez la page d'accord. Claude se connecte depuis les serveurs d'Anthropic : le service doit être joignable sur internet, en https, à une adresse IPv4 publique, sans redirection vers un autre nom. Un service réservé au réseau de la maison ou à un VPN ne marchera pas avec claude.ai. Dans une organisation (Team, Enterprise), un propriétaire ajoute d'abord le connecteur.

**Claude Code.**

```sh
claude mcp add --transport http fantomes https://VOTRE-ADRESSE/mcp
```

Puis `/mcp` dans Claude Code pour se connecter. Le retour se fait sur `localhost` : un réseau local suffit.

**Autre client MCP.** S'il sait s'inscrire seul (RFC 7591) et revient sur cet appareil, rien à régler. S'il revient sur un site, ajoutez son adresse exacte à `MCP_RETOURS`. S'il ne sait pas ouvrir la page d'accord : « Mes agents », « Un autre agent » crée un jeton à coller dans l'en-tête `Authorization: Bearer …`.

**Niveaux**, choisis par la personne :

| Niveau | Portée | L'agent peut |
| --- | --- | --- |
| Regarder seulement | `lire` | voir l'état, les lettres, les fiches et le radar |
| Regarder et préparer | `lire preparer` | en plus : profil, préparation, écarts, notes privées, lecture de la boîte, analyse du radar, envoi de ce qui est **déjà confirmé** |

Aucun niveau ne confirme un envoi, ne relie une boîte, ne partage ni ne supprime.

**Durées.** Jeton d'accès : 1 heure. Jeton de renouvellement : remplacé à chaque usage. Fin de l'accord : 90 jours, puis on recommence. « Couper l'accès » dans « Mes agents » agit tout de suite. Comme avant, un compte sans connexion au web depuis 90 jours se ferme aux agents.

**Derrière votre entrée HTTP**, laissez passer `/mcp`, `/oauth/…` et `/.well-known/…` sans authentification ajoutée devant.

Un agent voit les données de sa personne. Celle-ci choisit donc à quel fournisseur elle les confie. Menaces et limites : [connecteur MCP](connecteur-mcp.md).

## Suivre l'original

`src/` n'est pas modifié. Seul `service/src/famille/adaptateur.py` change le comportement du moteur, en mémoire. Après une fusion, lancez `python service/tests/tout.py` : un test de contrat échoue si une fonction utilisée a changé. Les listes livrées avec l'image vieillissent : reconstruisez-la au moins une fois par trimestre.

## Limites

- **`/data` n'est pas chiffré**, sauf les mots de passe : chiffrez le disque. La personne qui administre le serveur peut tout lire.
- Une personne retirée de l'annuaire garde sa session 12 heures et ses agents 90 jours au plus. Ses envois confirmés et ses relances continuent : supprimez son espace avec elle, ou coupez-les, avant de fermer son compte.
- Messagerie avec un mot de passe d'application seulement. Outlook.com exige OAuth : non géré.
- Un SMTP coupé au milieu d'un envoi laisse un doute. Le service ne renvoie pas : il demande à la personne de vérifier ses messages envoyés.
- Les réponses sont lues par des règles simples, en français, anglais, allemand et turc. Le reste est « à lire vous-même ».
- Les lettres sont des modèles, pas un conseil juridique.

## Choix faits, à valider

1. **Sélection par défaut** : seulement les sociétés dont une source montre qu'elles traitent des données dans le pays. Écrire à toutes donnerait nom et adresse à des sociétés qui ne les ont pas.
2. **Relances automatiques** : elles partent sans nouvel accord, si la première lettre est partie d'ici vers la même adresse. Chacun peut les couper.
3. **Le nom cherché par le radar vient de l'annuaire OIDC.** Un nom d'usage différent doit y être ajouté.
4. **Une adresse e-mail secondaire citée dans une lettre** est déclarée, pas prouvée.
5. **L'agent peut modifier les informations de la personne**, donc le contenu des lettres à confirmer. Une lettre déjà confirmée perd alors son accord.
