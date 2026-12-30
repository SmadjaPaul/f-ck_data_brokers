# Radar et fils

La personne retrouve ses traces publiques, écarte les homonymes, puis garde, efface elle-même ou demande la suppression. Son agent ajoute et conseille ; elle seule trie et décide. Code : `src/suivi/`.

## Choix

- **Le serveur ne cherche rien avec votre identité.** Il prépare des liens (moteurs, Pages Blanches, annuaire des entreprises) que la personne ouvre dans son navigateur, puis elle note les pages utiles. Il n'ouvre aucune page signalée.
- **La gravité est une règle simple** appliquée à ce qu'on a écrit de la page (adresse, téléphone, naissance, proches, sujets sensibles). Une aide au tri, pas un jugement.
- **Une page quelconque** : un texte d'opposition et d'effacement à envoyer soi-même, puis le [déréférencement](https://www.cnil.fr/fr/le-dereferencement-dun-contenu-dans-un-moteur-de-recherche).
- **Fuites** : le catalogue public de [Have I Been Pwned](https://haveibeenpwned.com) (licence CC BY 4.0, source à citer avec un lien), croisé avec les services déclarés. Aucune adresse ne part. La recherche par adresse, payante, n'est pas construite.
- **Fils** : un compte = un nom de service, ses domaines, un libellé (« adresse principale », « alias »). Jamais d'adresse, de numéro ni de mot de passe. Banque, État, santé, travail : on garde sa vraie adresse et son vrai nom. Aucun service d'alias n'est nommé : `GUIDE_ALIAS_URL` mène au guide choisi par qui administre.

## Limites

- « Rien trouvé » ne prouve rien.
- Une fuite sur un service ne dit pas que **votre** compte y est. Le croisement se fait sur le nom ou le domaine : il peut manquer une fuite, ou rapprocher deux services homonymes.
- La sorte d'un compte est devinée d'après son nom : à corriger au besoin.
- Un mot de passe fait de mots ordinaires ne se distingue pas d'un libellé.
- Les liens de recherche et la réponse de Have I Been Pwned n'ont pas été essayés contre les vrais sites : tests avec de fausses données.
- Un pseudonyme suffit sur un site sans enjeu ; jamais pour un achat livré, la banque, l'État, la santé ou le travail, et jamais le nom d'une vraie personne.
