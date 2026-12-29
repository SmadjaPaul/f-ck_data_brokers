# Radar : ce qui est public ou a fuité

Date des vérifications : 29 décembre 2026.

But : une personne retrouve les informations publiques qui la concernent, écarte les homonymes, puis choisit de garder, d'effacer elle-même ou de demander la suppression. Son agent recommande, elle décide.

## Choix

Trois sources automatiques, toutes gratuites et sans clé, plus des recherches que la personne ouvre elle-même.

| Source | Trouve | Ce qui part | Conditions | Limites |
| --- | --- | --- | --- | --- |
| [XposedOrNot](https://github.com/XposedOrNot/XposedOrNot-API) | les fuites connues d'une adresse e-mail | l'adresse complète, vers une société indienne | code MIT ; [usage personnel gratuit, mention obligatoire](https://xposedornot.com/terms) | 2 appels par seconde, 25 par heure, 100 par jour |
| [API Recherche d'entreprises](https://github.com/annuaire-entreprises-data-gouv-fr/search-api) | les mandats de dirigeant ou d'élu à un nom | prénom, nom, mois de naissance si la personne l'indique | API ouverte de l'État | 7 appels par seconde ; les entreprises « non diffusibles » n'y sont pas |
| Comptes publics : GitHub et Bluesky | un compte au même pseudo | le pseudo | API publiques documentées | deux sites seulement |
| Recherches guidées : Google, Bing, Qwant | le reste | rien ne part du service | la personne ouvre le lien dans son navigateur | elle ajoute à la main les pages utiles |

Have I Been Pwned reste branchable avec `HIBP_CLE`. Sa recherche par adresse est payante : elle est donc éteinte par défaut. Sa [documentation](https://haveibeenpwned.com/API/v3), relue sur place le 29 décembre 2026, demande aussi de citer la source avec un lien (licence CC BY 4.0) et d’envoyer un en-tête `user-agent` : le service fait les deux.

Chaque source respecte une petite interface (`service/src/famille/radar/sources.py`) : en ajouter ou en retirer une ne touche pas au reste.

## Règles

- **Rien sans preuve ni accord.** Une adresse e-mail se prouve par la connexion ou par un code reçu ; un pseudo, par un code placé dans la bio GitHub. Avant la première analyse, la personne lit ce qui partira et vers qui.
- **Le nom vient du compte de connexion.** On ne peut pas en saisir un autre, sinon le radar servirait à enquêter sur autrui. C'est l'annuaire familial qui fait foi.
- **La personne trie les homonymes.** Le mois de naissance aide, mais le service ne tranche jamais seul. Un homonyme écarté ne revient pas.
- **Une panne n'est pas une bonne nouvelle.** Si une source ne répond pas, la page le dit ; rien n'est marqué comme disparu.
- **« Rien trouvé » ne prouve rien**, et la page le rappelle.
- **Le service n'ouvre aucune page signalée** : ni la personne ni l'agent ne peuvent le faire naviguer.

## Projets étudiés

| Projet | Licence et activité | Coût | Risques | Décision |
| --- | --- | --- | --- | --- |
| [Mozilla Monitor](https://github.com/mozilla/blurts-server) | MPL-2.0 ; l'offre payante Monitor Plus a fermé | gratuit | Next.js, PostgreSQL et Pub/Sub : trop lourd pour une famille | idées reprises : gravité, conseil, état « réglé » |
| [Have I Been Pwned](https://haveibeenpwned.com/API/v3) | service privé, actif | payant par adresse | l'adresse part chez un tiers | option |
| [SpiderFoot](https://github.com/smicallef/spiderfoot) | MIT | gratuit, mais beaucoup de modules demandent une clé | fait pour enquêter sur autrui, plus de 200 modules à surveiller | écarté |
| [Maigret](https://github.com/soxoj/maigret) | MIT, version 0.6.7 du 21 novembre 2026 | gratuit | lit des milliers de sites sans leur accord ; faux positifs | écarté |
| [Sherlock](https://github.com/sherlock-project/sherlock), [nexfil](https://github.com/thewhiteh4t/nexfil), [WhatsMyName](https://github.com/WebBreacher/WhatsMyName) | MIT, MIT, CC BY-SA 4.0 | gratuit | même méthode que Maigret | écartés |
| [Holehe](https://github.com/megadose/holehe) | GPL-3.0, dernière version en juillet 2022 | gratuit | passe par « mot de passe oublié » : peut alerter le titulaire et enfreint les conditions des sites | écarté |
| [h8mail](https://github.com/khast3x/h8mail) | BSD | dépend de services payants | manipule des mots de passe fuités | écarté |

La liste [awesome-osint](https://github.com/jivoi/awesome-osint) a servi de point de départ. La plupart de ses moteurs de fuites (DeHashed, LeakCheck, Intelligence X, robots Telegram) vendent ou montrent les données volées elles-mêmes : écartés. API de recherche de Google : fermée aux nouveaux clients et arrêtée le 1er janvier 2027.

Candidats pour plus tard : BODACC (annonces légales, ouvert, mais sans recherche fiable par personne) et HAL (publications scientifiques).

## Limites connues

- Les réponses des sources ont été programmées d'après leur code publié et testées avec de fausses données. Aucune vraie recherche n'a été lancée.
- La licence des données de l'API Recherche d'entreprises n'a été lue que par des sources secondaires.
- Le radar ne voit ni les réseaux fermés, ni ce qui n'est pas indexé.
