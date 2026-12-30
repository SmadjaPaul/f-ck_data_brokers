# Couper les fils : se défaire de ses pivots

Recherche faite le 29 décembre 2026.

Un **pivot** est un identifiant réutilisé partout : adresse e-mail, téléphone, pseudo, photo, nom, date de naissance. Il relie des comptes qui n'ont rien à se dire : une fuite chez l'un renseigne sur les autres.

## Le choix

1. **Une adresse par compte, sur un domaine partagé par beaucoup de monde**, avec une offre gratuite (DuckDuckGo, SimpleLogin). Coût : 0.
2. **Garder la vraie adresse** pour la banque, l'État, la santé, le travail, l'assurance.
3. **Sur le domaine de la famille**, utiliser les alias de l'hébergeur de boîtes déjà en place, pour ce qui peut dire « je suis de cette famille ». Rien à acheter.
4. **Ne pas auto-héberger** un service d'alias.
5. **Payer seulement pour le confort** (plus de 10 alias chez SimpleLogin, saisie automatique) :

| | 1 personne | 5 à 6 personnes |
| --- | --- | --- |
| Recommandé (offres gratuites) | 0 | 0 |
| Confort, payant | Proton Pass Plus ou SimpleLogin premium, environ 36 $/an | Proton Pass Family (6 personnes), environ 60 $/an au renouvellement |
| SimpleLogin auto-hébergé | un serveur à louer, plus le temps de le tenir | idem |

Prix en dollars relevés dans des extraits de recherche, divergents d'une page à l'autre : à vérifier avant d'acheter.

## Comparatif

« Lu » : page ou code ouvert. « Extrait » : résultat de recherche non ouvert.

| Service | Gratuit | Payant | Répondre depuis l'alias | Auto-hébergé | Niveau de preuve |
| --- | --- | --- | --- | --- | --- |
| SimpleLogin | 10 alias, 1 boîte | ≈ 36 $/an : alias illimités, domaines, boîtes | oui | oui, AGPL | prix : extrait ; code : lu |
| addy.io | alias standard illimités, 10 sur domaine partagé, sans réponse | Lite ≈ 12 $/an (1 domaine, 50 alias partagés), Pro ≈ 36 $/an | payant | oui, AGPL | prix : extrait ; code : lu |
| Firefox Relay | 5 alias, 50 pour certains comptes | ≈ 12 $/an, liste d'attente selon les pays | payant (extrait) | code MPL-2.0, non pensé pour soi | limites : code lu ; prix : extrait |
| DuckDuckGo | alias illimités | aucun | oui | non | extrait |
| Apple « Masquer mon adresse » | non | iCloud+, dès ≈ 1 €/mois | oui (non vérifié ici) | non | extrait |
| Cloudflare Email Routing | réception illimitée, 200 règles par domaine | — | pas de fonction « répondre » (voir plus bas) | non | documentation lue |
| Migadu (hébergeur de boîtes) | non | Micro ≈ 19 $/an, Mini ≈ 90 $/an ; boîtes, alias, domaines illimités, plafond d'envois partagé (Micro : 20 par jour) | oui, avec une « identité » ou le droit d'envoi libre | non | extrait |

### Proton

- **Pass Plus / Family** : alias illimités, domaine personnel, boîtes multiples, et le premium de SimpleLogin (extrait).
- **Surveillance du dark web** : les adresses Proton, les alias, et jusqu'à 10 adresses extérieures par personne, chacune validée par elle. Sources annoncées : collecte propre, Constella Intelligence et Have I Been Pwned (extrait). **Aucune API ni export trouvé** : notre radar ne peut pas s'y brancher. Il garde XposedOrNot et, en option, Have I Been Pwned.
- **Mail gratuit** : 1 Go, 1 adresse, 150 envois par jour, **sans IMAP ni SMTP** (extrait). Une boîte Proton gratuite ne peut donc pas être reliée à ce service pour l'envoi des lettres ; une offre payante passe par un logiciel passerelle que nous n'avons pas essayé. Gardez la boîte reliée pour les courtiers.
- **Depuis Gmail** : « Easy Switch » importe et fait suivre ; un compte gratuit relie un seul Gmail, et seule la boîte de réception suit (extrait).

### Have I Been Pwned pour un domaine

Gratuit jusqu'à 10 adresses fuitées sur le domaine, puis environ 53 $/an jusqu'à 25 (extrait), après preuve qu'on tient le domaine. Très utile pour le domaine familial, qu'il couvre en entier, alias compris. Mais celui qui le consulte voit les fuites de **tous** : c'est à la personne qui administre, avec l'accord de chacun, hors de ce service.

## Le domaine de la famille

**Un domaine qui porte le nom de la famille est lui-même un pivot.** `boutique@nom-de-famille.example` et `forum@nom-de-famille.example` se relient à vue d'œil. Un alias par site n'y cache que l'adresse exacte, pas la personne. Il sert à couper le courrier indésirable et à savoir qui a fui. Même chose pour `vous+site@…` : l'adresse de base se lit dedans.

**Un domaine n'a qu'un destinataire de courrier (MX).** Si un hébergeur de boîtes tient le domaine principal, ni Cloudflare Email Routing ni SimpleLogin ne peuvent le prendre sans le remplacer. La documentation de Cloudflare le dit : pas de routage avec un serveur de courrier externe.

| Où poser les alias | Coût par an | Ce qui reste reliable |
| --- | --- | --- |
| Chez l'hébergeur de boîtes du domaine principal | 0 | la famille (le nom est dans l'adresse) |
| Un sous-domaine confié à un autre service | 0 | la famille : le domaine parent se lit. Chez Cloudflare, l'ajout d'un sous-domaine part du domaine principal : probablement impossible si ses MX sont ailleurs (à vérifier). Pas d'attrape-tout sur un sous-domaine. |
| Un second domaine au nom neutre | ≈ 10 à 15 € (non vérifié) | les membres entre eux : peu de gens l'utilisent. Titulaire à masquer. |
| Le domaine partagé d'un service d'alias | 0 | rien par l'adresse ; dépendance au service |

**Si le domaine expire**, un autre peut l'acheter et recevoir le courrier, codes de récupération compris. Renouvellement automatique, moyen de paiement suivi, et jamais un compte vital sans seconde voie de secours. Un service d'alias qui ferme pose le même problème : gardez la liste des comptes.

**Attrape-tout** (tout ce qui arrive sur le domaine est accepté) : commode, mais les robots essaient des noms au hasard et le courrier indésirable passe. Préférez des adresses créées une à une, ou un motif par personne — en sachant que le préfixe devient un pivot.

### Cloudflare Email Routing suffit-il ?

Pour recevoir : oui, gratuitement, si le domaine est libre de tout autre serveur de courrier. Règles par adresse, attrape-tout, sous-adresses ; 200 règles par domaine (6 personnes × 40 comptes dépassent : il faut alors un Worker), 200 destinataires, 25 Mio par message.

Pour répondre : pas directement. Cloudflare a désormais un service d'envoi (API et SMTP), mais vers des destinataires quelconques il demande l'offre Workers payante (5 $/mois), et son jeton d'envoi permet d'écrire depuis tous les domaines du compte : à ne pas confier à la famille.

**API** : la permission la plus étroite est « Email Routing Rules Write », limitée à une seule zone. Les destinataires dépendent d'une autre permission, de niveau compte, à ne pas donner. Le jeton permet tout de même de modifier **toutes** les règles de la zone, donc de détourner l'alias d'une personne vers une autre : il reste dans le service, jamais chez un agent.

### Avec un hébergeur à alias et Cloudflare, qu'apporte le payant ?

| Apport | Vraiment neuf ? |
| --- | --- |
| Un domaine neutre partagé avec des inconnus | **oui**, et les offres gratuites le donnent déjà |
| Répondre depuis l'alias sans rien régler | un peu : l'hébergeur sait le faire avec une identité |
| Créer et couper un alias depuis le gestionnaire de mots de passe | confort |
| Surveillance du dark web | alertes dans Proton seulement ; rien pour le radar |
| Alias sur le domaine de la famille | non : déjà fait par l'hébergeur |

### Auto-héberger SimpleLogin ou addy.io

Les deux dépôts sont actifs (dernier commit lu : 23 décembre 2026) et sous AGPL. SimpleLogin demande un serveur avec le port 25, 80 et 443 ouverts, au moins 2 Go de mémoire conseillés, et les enregistrements MX, DKIM, SPF et DMARC. Il faut aussi un PTR et une adresse IP sans mauvaise réputation, souvent refusés par les fournisseurs d'accès et parfois par les hébergeurs.

Il débloque le premium (une case `lifetime` en base). Il perd l'essentiel : le domaine est le vôtre, donc reliable. Il n'apporte pas de surveillance du dark web (le contrôle de fuites de SimpleLogin demande une clé Have I Been Pwned payante). Une panne coupe le courrier de tous. **Non.**

## Identité d'emprunt

**Oui** : un pseudonyme et un nom affiché neutre sur les sites sans enjeu (forum, jeu, lettre d'information).

**Jamais** : banque, État, assurance, travail, santé, achats livrés, contrats. **Jamais** le nom d'une vraie personne : c'est de l'usurpation. **Jamais** de faux papiers.

Un nom d'emprunt réutilisé partout **devient à son tour un pivot** : un par compte, ou un par cercle. Une boîte Gmail ou Proton au nom affiché neutre reste la même adresse : le nom ne coupe aucun fil à lui seul. Les conditions d'un service peuvent exiger le vrai nom : les lire.

## Parcours

**Ma boîte est chez Gmail ou un autre.** Protéger la boîte (mot de passe unique, double authentification) ; choisir un service d'alias ; changer l'adresse des comptes les plus utilisés, un par un ; mettre un nom affiché neutre ; changer de boîte plus tard si on veut, sans supprimer l'ancienne.

**Mon adresse est sur le domaine de la famille.** Même chose, avec le service d'alias choisi par la personne qui s'occupe de la maison (`ALIAS_NOM` et `ALIAS_URL`), et en sachant que ce domaine relie à la famille.

### Ce que l'agent fait, et ne fait pas

Par ce service, il lit la liste, propose un compte et note qu'un remplacement est prêt. Seule la personne marque « changé » ou « gardé ». Il ne peut rien sur les comptes importants.

De son côté, avec ses propres outils et l'accord de la personne, il peut préparer un alias dans un compte d'alias qu'elle lui a ouvert, ou remplir un réglage qu'elle valide.

Il ne doit pas créer de comptes en série ni contourner un captcha. Proton écrit que les comptes ouverts par des robots sont fermés et qu'en avoir plusieurs gratuits n'est pas un usage accepté ; il est aussi interdit d'en créer au nom d'un autre pour le lui remettre ensuite ([conditions, copie d'Open Terms Archive](https://github.com/OpenTermsArchive/contrib-versions/blob/main/ProtonMail/Terms%20of%20Service.md), lue). Google interdit la création de faux comptes ([conditions](https://policies.google.com/terms), lues dans la même archive). Un « compte de substitution » est donc un **alias**, pas une seconde boîte.

## Créer des alias depuis le service (conçu, pas codé)

Cette version n'appelle aucun service d'alias. Pour plus tard, une interface interchangeable à deux gestes :

```python
class FournisseurAlias(Protocol):
    def creer(self, site: str) -> str: ...    # rend l'adresse créée
    def couper(self, adresse: str) -> None: ...
```

- La personne confirme chaque création et chaque coupure dans le web ; un agent ne fait que proposer.
- Le service garde quel alias est à qui, et refuse de toucher celui d'un autre.
- SimpleLogin : la clé d'API vaut pour tout le compte (aucune portée dans le code). Une clé par personne, chiffrée comme le mot de passe de messagerie.
- Cloudflare : « Email Routing Rules Write » sur une zone, jeton du service.
- Migadu : portée des clés non trouvée, à traiter comme un accès d'administration. Un motif de réécriture par personne, posé à la main, évite toute clé.

## Le kit de départ

`/pivots/kit` : trois étapes, une fois. Ouvrir son service d'alias ; créer trois alias (« achats », « forums », « newsletters ») ; prendre un nom d'emprunt tiré au hasard. La personne recopie elle-même les textes dans son coffre de mots de passe.

Le service n'écrit rien dans le coffre, ne voit aucun mot de passe, ne garde ni alias ni nom d'emprunt : seulement les étapes cochées, par la personne seule. Son agent les lit et la guide.

Un alias « achats » commun à toutes les boutiques les relie encore entre elles : il coupe le lien avec l'adresse principale, pas tous les fils. Un alias par site va plus loin.

## Pour une cinquantaine de personnes

Même choix par défaut : SimpleLogin hébergé et gratuit, un compte par personne. Le générateur de Bitwarden crée alors l'alias au moment de l'inscription à un site ([aide](https://bitwarden.com/help/generator.md), extrait de recherche). À essayer d'abord : que la clé de l'offre gratuite y soit acceptée.

| Option | Coût par an | Friction |
| --- | --- | --- |
| SimpleLogin gratuit | 0 | un compte à ouvrir, 10 alias |
| SimpleLogin auto-hébergé | domaine neutre, relais d'envoi, exploitation | la plus faible : connexion par l'annuaire OIDC, quota réglable (`OIDC_WELL_KNOWN_URL`, `MAX_NB_EMAIL_FREE_PLAN`, lus dans le code) |
| Proton Pass Family, environ 9 groupes de 6 | ≈ 540 $ (à vérifier) | groupes à gérer |
| Proton Pass Professional | ≈ 2 900 $ (4,85 $ par mois et par personne, à vérifier) | faible |

À cette taille l'auto-hébergement devient défendable, mais une panne bloque les codes et les réinitialisations de tout le monde. Seulement en essai, avec quelques volontaires. Les alias ne passent pas d'un domaine à l'autre : changer d'avis oblige à refaire chaque compte.

## Pas de boîte commune pour de vrais comptes

Une seule boîte ouverte à tous paraît simple, et brouille l'identité. Mais **celui qui la lit peut réinitialiser les mots de passe des autres** (le lien arrive dans la boîte), voir leurs achats et leurs codes. Un membre ou un appareil compromis les expose tous, et personne ne sait qui a fait quoi. Elle ne convient qu'à ce qui n'a **aucune valeur** : un téléchargement, une inscription jetable. Jamais un compte à garder, à payer ou à récupérer.

## Intégrer à son homelab

| Besoin | Comment |
| --- | --- |
| Connexion | l'annuaire OIDC existant ; rien de propre aux fils |
| Secrets | ceux du service (`FAMILLE_CLE`, secret OIDC) dans le coffre habituel. `ALIAS_NOM` et `ALIAS_URL` ne sont pas secrets |
| Sauvegarde | la liste des fils est dans le dossier de chacun, sous `/data` : la sauvegarde du service la couvre. Elle dit quels comptes chacun a : disque chiffré |
| Entrée publique du connecteur | la même que pour le reste : `/mcp`, `/oauth/…`, `/.well-known/…` (voir [le service](service-familial.md)) |
| Alias | hors du service : hébergeur de boîtes ou service d'alias. `ALIAS_NOM` et `ALIAS_URL` mènent la famille à la bonne porte |

## Limites

- Le service ne vérifie rien : il note ce que la personne dit avoir changé.
- Changer d'adresse n'efface pas l'ancienne des bases existantes ni des fuites passées.
- Un site peut relier des comptes autrement : téléphone, carte bancaire, adresse postale, navigateur.
- Les pages de Proton, SimpleLogin, Migadu et Have I Been Pwned n'ont pas pu être ouvertes depuis l'environnement de recherche.

## Sources

Consultées le 29 décembre 2026.

**Lues** : documentation de Cloudflare ([dépôt](https://github.com/cloudflare/cloudflare-docs) : `email-service` — tarifs, limites, règles, domaines, SMTP — et permissions d'API), [SimpleLogin](https://github.com/simple-login/app), [addy.io](https://github.com/anonaddy/anonaddy), [Firefox Relay](https://github.com/mozilla/fx-private-relay), conditions de Proton et Google via [Open Terms Archive](https://github.com/OpenTermsArchive/contrib-versions).

**Extraits de recherche, non ouverts** :
- Proton : [tarifs de Pass](https://proton.me/pass/pricing), [Pass Monitor](https://proton.me/blog/proton-pass-monitor), [transfert depuis Gmail](https://proton.me/support/automatic-forwarding-gmail), [offre gratuite](https://paulobrien.com/proton-mail-free-plan/).
- SimpleLogin : [prix](https://cyberpresso.com/reviews/simplelogin-review), [avis sur l'offre](https://emailalias.io/blog/simplelogin-vs-proton-pass/).
- addy.io : [tarifs](https://addy.io/pricing/). Firefox Relay : [prix](https://www.aliasfleet.com/blog/is-firefox-relay-worth-it). DuckDuckGo : [aide](https://duckduckgo.com/duckduckgo-help-pages/email-protection). Apple : [iCloud+](https://www.macrumors.com/guide/icloud/).
- Migadu : [tarifs, page tierce](https://fanpino.com/en/blog/migadu-pricing-2026-flat-per-account-plans-explained/), [envoi depuis un alias](https://mailchooser.com/guides/catch-all-email-aliases-send-from/), [client d'API et motifs](https://pkg.go.dev/git.sr.ht/~timharek/migadu).
- [Have I Been Pwned, abonnements](https://haveibeenpwned.com/Subscription).
