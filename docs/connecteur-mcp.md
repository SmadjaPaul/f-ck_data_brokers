# Connecteur MCP : menaces, parades, limites

Le service est à la fois la ressource MCP et son propre serveur d'autorisation OAuth 2.1 (`service/src/famille/autorisation.py`), d'après la [spécification MCP 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) et les [exigences de Claude](https://claude.com/docs/connectors/building/authentication), lues en décembre 2026. La connexion de la personne reste celle de votre annuaire OIDC.

## Menaces et parades

| Menace | Parade |
| --- | --- |
| Un inconnu inscrit un faux agent | L'inscription ne donne rien sans l'accord d'une personne connectée. Adresses de retour : Claude, cet appareil, `MCP_RETOURS`, au caractère près. Le nom annoncé est borné, échappé et présenté comme tel |
| Redirection vers un site pirate | Client ou adresse inconnus : page d'erreur, aucune redirection. La suite après connexion est gardée sur le serveur |
| Code intercepté | PKCE S256 obligatoire, usage unique, 60 secondes, lié au client et à l'adresse. Rejoué : tout ce qu'il a donné tombe |
| Jeton de renouvellement volé | Remplacé à chaque usage. Présenté deux fois : l'accord entier tombe |
| Jeton volé dans la base | Seules les empreintes sont gardées |
| Accord forgé ou page encadrée | Jeton anti-CSRF, origine vérifiée, `frame-ancestors 'none'` |
| Jeton d'un autre service | Jetons opaques émis ici seulement, paramètre `resource` vérifié. Les jetons de l'annuaire sont refusés, sauf si `MCP_AUDIENCE` est posé |
| Robot qui insiste | Limites par minute : 120 appels par jeton, 240 par personne ; points OAuth bornés. Réponse 429 |
| Inscriptions en masse | 200 au plus ; les jamais acceptées cèdent la place |
| Adresse piégée dans l'inscription | Les documents de client désignés par une URL ne sont pas gérés : le serveur n'ouvre aucune adresse venue d'un inconnu |

## Ce qui reste possible

- **Un agent trompé par un contenu piégé.** Objets d'e-mails et titres de pages viennent d'inconnus. Ils sont marqués « non fiable », mais un agent peut quand même obéir. Il ne peut pas confirmer un envoi. En « Regarder et préparer », il peut changer le profil, écarter des courtiers, écrire des notes et faire partir ce qui était déjà confirmé. Avec ses autres outils (web, e-mail), il peut aussi envoyer ailleurs ce qu'il a lu. Dans le doute : « Regarder seulement ».
- **Le fournisseur du modèle voit ce que l'agent lit** : identité, adresses, lettres, réponses, traces. Couper l'accès n'efface pas ce qui est déjà parti.
- **Un lien d'accord envoyé par quelqu'un d'autre.** La page le dit : sans liaison lancée soi-même, refuser. Claude vérifie de son côté que le retour correspond à sa propre demande.
- **Adresse de cet appareil.** Un programme malveillant déjà installé peut se présenter comme Claude Code. La page l'annonce ; seul le bon sens la protège.
- **Un débit partagé.** Derrière une entrée HTTP, le service ne se fie à aucune adresse d'origine : un robot peut saturer les inscriptions et retarder une liaison d'une minute.
- **Annuaire.** Retirer quelqu'un de l'annuaire ne coupe pas ses agents avant 90 jours : coupez-les ou supprimez son espace.
- **Pas encore essayé avec le vrai claude.ai.** Le parcours est testé contre la spécification, pas contre les serveurs d'Anthropic.
