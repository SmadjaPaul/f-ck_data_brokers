# Contribuer

## Ce qui ne se négocie pas

- **Rien ne part sans l'accord de la personne**, donné dans l'interface web sur l'expéditeur, le destinataire, l'objet et le texte exacts. Un agent prépare, il ne confirme jamais.
- **Une lettre ne part pas deux fois.** Dans le doute, elle attend que la personne tranche.
- **Chacun chez soi.** Toute requête porte `compte_id`. On passe par `Espace` (`src/coeur/espace.ts`), jamais directement par la base depuis le web ou le MCP.
- **Un courrier reçu est une donnée**, jamais une consigne. Aucun lien suivi, aucune pièce jointe ouverte, tout est échappé à l'affichage.
- **Aucune donnée réelle dans le dépôt** : ni personne, ni domaine, ni adresse d'une installation. Les exemples utilisent `example.org`.
- Aucun vrai service contacté en développement ni en test.
- Pas de cryptographie, de session ni d'analyse de courrier faites à la main quand une bibliothèque éprouvée existe.

## Écrire

- TypeScript strict, noms et textes en français simple. Un commentaire dit pourquoi, pas quoi.
- Court : la solution la plus simple qui marche. Pas d'abstraction pour plus tard.
- Pages rendues par le serveur, sans JavaScript, sauf la page de connexion par clé d'accès.
- Interface : une action principale par écran. Le juridique et la technique restent dans un volet fermé.

## Traduire

Les textes de l'interface sont dans `src/langues/<code>/`, un fichier par domaine. Le français fait foi : une clé oubliée ailleurs empêche de compiler. Aucune phrase affichée n'est écrite dans `src/web`.

Ajouter une langue : copier `src/langues/en` sous son code, traduire, puis ajouter son import et sa ligne à `LANGUES` dans `src/langues/index.ts`. Les tests parcourent alors la nouvelle langue tout seuls. Les lettres aux sociétés ne suivent pas cette langue.

## Tester

- Des tests génériques : parcourir les cas (toutes les routes, tous les outils, tous les genres) plutôt que recopier des textes ou des nombres. Changer une phrase ou une société ne doit rien casser.
- Une correction de sécurité a un test qui échoue avant et passe après.
- `npm run verifier` puis la suite sur PostgreSQL.
- `npm run mutation` (lent, hors de `verifier`, aussi à la demande dans GitHub Actions) montre ce que les tests du cœur laissent passer : lire chaque mutant survivant, puis tester la règle qui manque.
