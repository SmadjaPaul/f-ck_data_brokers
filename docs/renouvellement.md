# Renouvellement assisté depuis un coffre Bitwarden

**État : proposition. Rien n'est construit, et rien ne le sera sans accord.** Vérifications : 29 décembre 2026.

But : quand le radar signale une fuite avec mot de passe, aider la personne à changer ce mot de passe vite et sans perdre son accès.

## Règles non négociables

1. Aucun mot de passe n'est lu par le modèle, ni l'ancien ni le nouveau : ni dans un message, ni dans un résultat d'outil, ni dans une capture d'écran, ni dans un journal.
2. Aucun mot de passe ne part chez un tiers : seulement dans le coffre et sur le site concerné.
3. La personne confirme **chaque** changement, un par un.
4. Un retour arrière reste possible jusqu'à ce que la nouvelle connexion soit prouvée.
5. Le serveur familial ne reçoit jamais la clé du coffre, ni un mot de passe, même chiffré.

## Ce que Bitwarden propose, et pourquoi cela ne suffit pas

| Outil | Constat | Décision |
| --- | --- | --- |
| [Serveur MCP](https://github.com/bitwarden/mcp-server) | rend les éléments du coffre à l'assistant ; son guide conseille un modèle local et interdit de l'exposer sur un réseau | écarté : contraire à la règle 1 |
| [Agent Access](https://github.com/bitwarden/agent-access) | tunnel chiffré qui donne un identifiant sans ouvrir tout le coffre ; annoncé « early preview », interfaces instables ; conseille lui aussi de ne pas montrer les secrets au modèle | à suivre |
| Outil en ligne de commande `bw` | lit et modifie un élément sur l'ordinateur de la personne ; une session ouverte donne tout le coffre | retenu, sur l'ordinateur seulement |
| Historique du coffre | [les cinq derniers mots de passe](https://github.com/bitwarden/clients/blob/main/libs/common/src/vault/services/cipher.service.ts) d'un élément sont gardés | utile au retour arrière, insuffisant seul |

## Architecture proposée

```text
Serveur familial                 Ordinateur de la personne
┌────────────────────┐           ┌─────────────────────────────────────┐
│ radar : « compte X │  liste    │ petit programme local               │
│ à renouveler »     │──────────▶│  · demande la confirmation          │
│                    │  sans     │  · parle au coffre (bw)             │
│ agent : ordonne,   │  secret   │  · ouvre la page du site            │
│ explique           │◀──────────│  · rend un état : fait, raté, annulé│
└────────────────────┘           └─────────────────────────────────────┘
```

Le serveur et l'agent ne connaissent que le nom du site, la gravité et l'état. Le lien avec un élément du coffre se fait sur l'ordinateur, par le domaine exact.

Le programme local n'a aucun outil qui rende un secret. L'agent ne peut que **proposer** un ordre et **lire** un état. La confirmation s'affiche hors de sa portée, dans une fenêtre du système.

## Un changement, pas à pas

1. **Proposer.** Le radar marque « à renouveler ». L'agent met en premier la messagerie, la banque et les mots de passe réutilisés.
2. **Vérifier le site.** Le domaine vient du coffre, jamais du radar ni d'un message reçu. La page est cherchée à l'adresse normalisée [`/.well-known/change-password`](https://www.w3.org/TR/change-password-url/), en https et sur le même domaine. Sinon, la personne la trouve elle-même.
3. **Confirmer.** Fenêtre locale : site, identifiant et coffre concernés. Un accord vaut pour un compte et dix minutes.
4. **Préparer.** Le programme crée le nouveau mot de passe et l'enregistre **avant** de toucher au site, dans un élément séparé « X (nouveau, à vérifier) ». L'ancien ne bouge pas.
5. **Changer.** La personne remplit la page avec l'extension Bitwarden. Première version : le programme ne remplit rien.
6. **Prouver.** Elle se déconnecte, se reconnecte avec le nouveau, puis l'indique.
7. **Terminer.** Le nouveau remplace l'ancien dans l'élément d'origine ; l'ancien passe dans l'historique. L'élément provisoire part à la corbeille.

## Retour arrière

| Arrêt à l'étape | Ce qui est vrai | Que faire |
| --- | --- | --- |
| 4 | le site n'a pas changé | supprimer l'élément provisoire |
| 5, résultat inconnu | l'un des deux mots de passe ouvre le compte | les essayer tous les deux ; ils sont dans le coffre |
| 6, échec | le site a gardé l'ancien ou modifié le nouveau | garder les deux, puis « mot de passe oublié » |
| 7 | l'ancien est dans l'historique | le recopier si besoin |

Un retour arrière rétablit l'accès, pas un mot de passe fuité : il faut ensuite en choisir un autre. Avant le premier usage, la personne vérifie qu'elle a ses codes de secours et une sauvegarde chiffrée du coffre.

## Risques

| Risque | Parade |
| --- | --- |
| Une page piégée donne des ordres à l'agent | l'agent ne voit pas la page et n'a aucun outil d'écriture |
| Faux site | domaine tiré du coffre, comparaison exacte, https |
| Compte perdu | nouveau enregistré avant le changement, ancien gardé jusqu'à la preuve |
| Session `bw` volée sur l'ordinateur | session gardée en mémoire, fermée après chaque changement ; jamais dans un fichier, un argument ou une variable durable |
| Agent installé sur le même ordinateur, avec un terminal | il pourrait appeler `bw` lui-même : **ce cas n'est pas couvert**. Il faut un compte système séparé, ou renoncer |
| Coffre partagé en famille | prévenir les autres membres avant de changer un élément partagé |
| Messagerie de secours compromise | la renouveler en premier |

## Étapes, si la proposition est acceptée

1. **Sans aucun accès au coffre** : le radar affiche la liste ordonnée, le lien de changement et une case « fait ». Déjà très utile, presque sans risque. C'est ma recommandation.
2. Programme local qui crée l'élément provisoire et termine le remplacement, essayé sur un coffre de test.
3. Remplissage automatique : à étudier seulement si l'étape 2 a servi plusieurs mois, et site par site.

## À décider

- S'arrêter à l'étape 1, ou financer l'étape 2 ?
- L'agent personnel tourne-t-il sur le même ordinateur que le coffre ?
- Bitwarden hébergé par l'éditeur ou à la maison (Vaultwarden) ? La compatibilité de `bw` avec ce dernier devra être testée.

## Première étape faite : le contrôle des mots de passe (page « Couper les fils »)

La personne exporte son gestionnaire (CSV : Bitwarden, 1Password, Chrome, Proton Pass) et choisit le fichier sur la page. Tout se calcule dans son navigateur (`statique/mots-calcul.js`, testé dans `tests/mots.test.ts`) :

- **Exposé** : l'empreinte SHA-1 du mot de passe est cherchée par préfixe de 5 caractères (k-anonymat) chez Have I Been Pwned. Le service des fuites ne reçoit que ces 5 caractères ; la page est la seule dont la politique de sécurité (CSP) autorise ce domaine.
- **Réutilisé** : le même mot de passe sur plusieurs comptes de l'export.
- **Faible** : moins de 10 caractères, une seule sorte de caractères, une suite ou un mot courant. Une aide, pas une garantie.

Le serveur reçoit seulement, par compte, un nom, un domaine et ces drapeaux (`fils.mots`, migration `006_mots`) : ni mot de passe, ni identifiant, ni empreinte. Un compte inconnu est ajouté à la liste. Le score (`risque.ts`) pèse l'exposé à 45, le réutilisé à 25, le faible à 15, et conseille de changer le mot de passe. L'outil `risques` rend la liste à renouveler (`action: changer_mot_de_passe`, `agentPeutAgir: false` pour les comptes importants). La rotation elle-même, par l'agent de la personne avec son coffre déverrouillé, reste hors de ce dépôt.
