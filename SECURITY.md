# Sécurité

## Signaler une faille

En privé, par l'onglet « Security » du dépôt, bouton « Report a vulnerability ». **N'ouvrez pas de ticket public** et n'y joignez jamais de données réelles. Si le bouton manque, ouvrez un ticket qui demande seulement un contact privé, sans détail.

Seule la dernière version est corrigée.

## Ce qui est protégé

- **Rien ne part sans l'accord de la personne** sur l'expéditeur, le destinataire, l'objet et le texte exacts. Changer l'un d'eux annule l'accord.
- **Une lettre ne part pas deux fois** : dans le doute (coupure, arrêt brutal, base restaurée), elle attend que la personne tranche.
- **Chacun chez soi** : une personne ou son agent n'atteint rien chez les autres par l'interface ni par MCP.
- **Les agents** lisent et préparent ; ils ne confirment, n'envoient, ne règlent et ne suppriment rien.
- **Les courriers reçus** sont traités comme des données : aucun lien suivi, aucune pièce jointe ouverte.
- **Les mots de passe de messagerie** sont chiffrés avec `CLE`.
- Le conteneur tourne sans droits particuliers, sur un disque en lecture seule.

## Ce qui ne l'est pas

- **Qui administre le serveur peut tout lire** : la base et les sauvegardes ne sont pas chiffrées, et avec `CLE` les mots de passe de messagerie se déchiffrent. Un lien de récupération lui permet aussi d'ouvrir un compte (la personne le voit dans son journal). N'hébergez que pour des personnes qui vous font confiance.
- **L'expéditeur d'un courrier n'est pas authentifié** par le service : un message qui imite l'adresse d'une société peut changer l'état d'une demande (il ne fait rien partir). Cela dépend des filtres de votre messagerie.
- **Ce qu'un agent lit** part chez le fournisseur de son modèle, et un courrier piégé peut tenter de l'influencer.
- **Les lettres** passent par votre fournisseur de messagerie, et arrivent chez des sociétés qui les gardent.
- **Un jeton d'agent ou une session volés** donnent accès à l'espace de la personne.
- **Une personne retirée des groupes de l'annuaire** garde sa session (12 heures au plus). Ses agents et ses envois s'arrêtent dès que l'annuaire lui refuse l'entrée, ou 30 jours après sa dernière connexion ; les réponses à ses lettres sont lues tant que le compte existe. Suspendez le compte pour couper tout de suite.
- **Une base restaurée** ne connaît pas les demandes préparées après la sauvegarde : elles semblent jamais envoyées. Regardez vos messages envoyés avant de les préparer de nouveau.
- La limitation de débit ne remplace pas la protection de votre entrée HTTP contre un afflux de requêtes.
