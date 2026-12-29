# Audit du moteur avant d'en faire un service familial

Date : 29 décembre 2026. Révision lue : `318ba86` (version 1.0.0).

Portée : les modules de `src/fuck_data_brokers/` (environ 9 600 lignes, aucune dépendance), leurs données et les
workflows GitHub. Les 628 tests d'origine passent (2 ignorés). Les constats marqués **mesuré** ont été vérifiés en
exécutant le moteur avec une identité inventée et le réseau coupé ; les autres viennent de la lecture du code.
L'analyse d'origine, `docs/security-analysis.md`, reste valable et n'est pas répétée ici.

## Conclusion

Le moteur est sain pour **une personne sur son ordinateur** : écritures atomiques, verrou, TLS vérifié, boîte lue
sans rien marquer, prudence face aux réponses. Il n'est pas prévu pour plusieurs personnes, ni pour un serveur, ni
pour des réponses en français. Il se garde tel quel, à condition d'être entouré : un processus et un dossier par
personne, une confirmation liée au contenu exact, et un plafond d'envoi. Rien de tout cela n'existe chez lui.

## Appels réseau

| Destination | Où | Quand | Ce qui part | Décision pour le service |
| --- | --- | --- | --- | --- |
| `cppa.ca.gov` | `registry.fetch` | chargement de la liste, et premier usage après un changement de liste | rien de personnel | **coupé** : on utilise la liste livrée avec l'image |
| Serveur SMTP de la personne | `outbound.smtp_send` | envoi | lettres, identifiant et mot de passe, après TLS vérifié | conservé, derrière confirmation et plafond |
| Serveur IMAP de la personne | `inbound.inbox` | lecture des réponses | identifiant et mot de passe ; lecture seule (`readonly`, `BODY.PEEK`) | conservé |
| Page de formulaire d'un courtier | `formcheck.read_page` | à la demande (`checkform`) | aucune donnée personnelle, mais l'adresse IP | **coupé** : le service n'ouvre aucune page de courtier |
| Microsoft Graph, Gmail | `cloudmail`, `gmail` | si configurés | jeton OAuth, lettres | non exposé (demande un terminal) |
| SimpleLogin | `simplelogin` | si activé | adresse du courtier | non exposé |
| `api.pwnedpasswords.com` | `commands` (`password`) | à la demande | 5 caractères d'une empreinte | non exposé |
| `pypi.org` | `commands` (`update`) | à la demande | rien de personnel | non exposé : la mise à jour passe par l'image |

Le code ne contient ni télémétrie ni appel vers les auteurs.

## Fichiers écrits

Tout est sous `FDB_HOME` (sinon `~/.fuck_data_brokers`).

| Fichier | Contenu | Protection |
| --- | --- | --- |
| `state.json` | profil, liste, lettres, journal | mode 0600, remplacement atomique |
| `state.bak` | l'état de la sauvegarde précédente | mode 0600 |
| `state.lock` | verrou `flock` | une seule exécution à la fois |
| `mail.json` | serveurs de messagerie, sans mot de passe | mode 0600 |
| `outbox/*.eml`, `*.html` | brouillons et pages, **avec nom et adresses** | dossier 0700, fichiers 0600 |

`state.json` est en clair. Un lien symbolique, un lien dur ou un dossier d'un autre propriétaire est refusé. Un état
illisible arrête le moteur au lieu de repartir de zéro, ce qui évite de réécrire à tout le monde.

## Secrets

- Le mot de passe SMTP/IMAP vient de `FDB_SMTP_PASS` / `FDB_IMAP_PASS`, d'une saisie, ou du trousseau du système.
  Il n'y a pas de repli en clair. Dans un conteneur, le trousseau n'existe pas.
- Ces variables valent pour **tout le processus** : deux personnes ne peuvent pas partager un processus.
- Aucun secret dans le dépôt : `tests/test_repository.py` cherche les fuites à chaque push. Ce contrôle couvre aussi
  le code ajouté dans ce fork.
- Les workflows utilisent des clés (`CODEBERG_DEPLOY_KEY`, `LIST_DEPLOY_KEY`) absentes de ce fork. Voir « Workflows ».

## Traitement des réponses reçues

Points solides : le texte est classé par des règles, jamais par un modèle ; il est limité à 100 000 caractères ; nos
propres phrases citées sont retirées ; un échec DMARC/SPF bloque l'action ; les messages d'un inconnu sont mis de côté.

Quatre comportements ne conviennent pas à un service qui agit seul :

1. **Une réponse peut changer le destinataire.** Si un courtier écrit « envoyez à telle adresse » sur son propre
   domaine, `replies.read_reply` remplace l'adresse et remet la lettre en file. C'est suivre une instruction reçue.
2. **Une réponse peut fournir un lien** : `formcheck.form_link` garde l'adresse d'un formulaire pour l'afficher.
3. **Une réponse fabrique un nouvel envoi** : réponse à un refus, mise en demeure. Ces lettres partiraient au
   prochain `send` sans relecture.
4. **Le français n'est pas compris (mesuré).** Six réponses types (accusé, suppression, absence de données, demande
   de pièce d'identité, refus, renvoi vers un formulaire) sont toutes classées `unclear`. Seuls l'anglais,
   l'allemand et le turc sont lus.

## Ce qui manque pour plusieurs personnes

| Constat | Preuve | Réponse du service |
| --- | --- | --- |
| État global : variables d'environnement, compteur de verrou `storage.held`, caches | `storage.py`, `mailsettings.py` | un sous-processus par action, `FDB_HOME` propre à chaque personne |
| Aucune notion d'utilisateur ; MCP seulement sur entrée/sortie standard | `mcp_server.py` | OIDC, et un MCP HTTP écrit dans le service |
| `fdb_send` accepte `accept_warning: "yes"` **donné par l'agent** | `mcp_server.py`, `run_tool` | `fdb_send`, `fdb_mark_sent` et `fdb_teach` ne sont pas exposés ; aucune confirmation par MCP |
| L'accord est global (`letters_warning_accepted`), pas lié à un destinataire ni à un texte | `tracker.py` | confirmation par lettre : référence, destinataire, empreinte du contenu |
| Aucun plafond quotidien : `limit` vaut par appel | `tracker.send_all` | plafond glissant sur 24 heures, compté avant l'envoi |
| Arrêt entre l'acceptation SMTP et l'enregistrement : la lettre repartirait | `outbound.smtp_send`, puis `accepted()` | intention écrite avant l'envoi ; en cas de doute, la personne tranche |
| Lettres françaises absentes (anglais, allemand) | `templates.first_letter` | lettres et relances en français |

## France : la liste par défaut est trop large (mesuré)

Pour une personne en France, `letters` écrit **772 lettres** : toute société sans restriction géographique est jugée
valable, y compris plusieurs centaines d'entreprises inscrites aux registres américains. Chaque lettre donne un nom et
une adresse à une société qui, le plus souvent, ne détenait rien.

Le mode `optout-all` exige une preuve de présence sur le marché : il retient **33 sociétés** (27 par e-mail, 6 par
formulaire). Le service part de cette sélection et y ajoute les courtiers français et européens vérifiés.

Le recours CNIL est déjà décrit (`fr_gdpr`), avec 30 jours d'attente. Le RGPD parle d'**un mois** : le service en
compte 31.

## Workflows GitHub

Hérités de l'original, ils supposent ses secrets. Dans un fork, GitHub désactive en principe les tâches planifiées
tant que personne ne les active. `tests.yml` reste utile. **Ne pas activer** `backup-codeberg`, `update-brokers`,
`check-addresses`, `remind-refresh` ni `publish`. Ils ne sont pas modifiés, pour ne pas gêner les mises à jour.

## Suivre les mises à jour de l'original

Le service vit dans `service/`, sans modifier `src/`. Un seul module, l'adaptateur, change le comportement du moteur,
dans le sous-processus uniquement. Un test de contrat échoue si une fonction dont il dépend change de nom ou de forme.
