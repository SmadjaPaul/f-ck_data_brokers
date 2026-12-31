# Radar et fils

La personne retrouve ses traces publiques, écarte les homonymes, puis garde, efface elle-même ou demande la suppression. Son agent ajoute et conseille ; elle seule trie et décide. Code : `src/suivi/`.

## Choix

- **Les liens de recherche** (moteurs, Pages Blanches, annuaire des entreprises) s'ouvrent dans le navigateur de la personne, qui note les pages utiles. Le serveur n'ouvre aucune page signalée.
- **« Mes adresses » : recherche réelle, sur demande.** La personne déclare une adresse ou un pseudo à elle (case « c'est à moi » obligatoire, saisie libre, aucune preuve par lien). Elle lance la recherche ; la valeur complète part vers un moteur isolé ([OpenOSINT](https://github.com/OpenOSINT/OpenOSINT), holehe, sherlock) qui interroge des sites tiers, et elle en est prévenue avant. Courriel et pseudo seulement. Les trouvailles deviennent des traces, lues par leur seule propriétaire. Chaque recherche entre au journal (qui, quand, sorte, valeur abrégée), gardé trois ans puis purgé chaque jour, plafonnée à 10 par jour et par personne. L'administration lit ce journal, jamais le résultat. Le moteur est un pod à part : sans base, sans volume, sans jeton d'API ; réseau limité à l'appli et à l'Internet public (kube-ops `docs/operations/fantomes.md`). Il ne tourne que si `SONDE_URL` et `SONDE_CLE` sont réglés.
- **La gravité est une règle simple** appliquée à ce qu'on a écrit de la page (adresse, téléphone, naissance, proches, sujets sensibles). Une aide au tri, pas un jugement.
- **Une page quelconque** : un texte d'opposition et d'effacement à envoyer soi-même, puis le [déréférencement](https://www.cnil.fr/fr/le-dereferencement-dun-contenu-dans-un-moteur-de-recherche).
- **Fuites** : le catalogue public de [Have I Been Pwned](https://haveibeenpwned.com) (licence CC BY 4.0, source à citer avec un lien), croisé avec les services déclarés. Aucune adresse ne part. La recherche par adresse, payante, n'est pas construite.
- **Fils** : un compte = un nom de service, ses domaines, un libellé (« adresse principale », « alias »). Jamais d'adresse, de numéro ni de mot de passe. Banque, État, santé, travail : on garde sa vraie adresse et son vrai nom. Aucun service d'alias n'est nommé : `GUIDE_ALIAS_URL` mène au guide choisi par qui administre.

## Limites

- « Rien trouvé » ne prouve rien.
- Une fuite sur un service ne dit pas que **votre** compte y est. Le croisement se fait sur le nom ou le domaine : il peut manquer une fuite, ou rapprocher deux services homonymes.
- La sorte d'un compte est devinée d'après son nom : à corriger au besoin.
- Un mot de passe fait de mots ordinaires ne se distingue pas d'un libellé.
- Les liens de recherche, la réponse de Have I Been Pwned et le moteur n'ont pas été essayés contre les vrais sites : tests avec de fausses données.
- Certains sites interrogés par le moteur envoient un courriel de réinitialisation à l'adresse cherchée : la personne en est prévenue.
- Le moteur, s'il était compromis, pourrait envoyer sa clé et les valeurs reçues à n'importe quel site public ; le réseau l'empêche seulement d'atteindre le cluster et le LAN.
- Un pseudonyme suffit sur un site sans enjeu ; jamais pour un achat livré, la banque, l'État, la santé ou le travail, et jamais le nom d'une vraie personne.
