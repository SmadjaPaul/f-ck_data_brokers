# Chasse aux fantômes

Vos données traînent chez des sociétés que vous ne connaissez pas. Ce service, à héberger chez soi, aide chaque personne d'une maison à les faire effacer.

1. Il prépare les lettres (RGPD).
2. Vous relisez et confirmez. **Rien ne part sans vous.**
3. Il envoie, lit les réponses et prépare les relances.

Votre agent personnel peut préparer le travail par MCP. Il ne confirme jamais.

> Réécriture en cours, pas encore utilisable. Où on en est : [feuille de route](docs/feuille-de-route.md).

## Développer

Node.js 24 ou plus.

```sh
npm ci
npm run verifier
TEST_POSTGRES=postgres://postgres@localhost/postgres npm test   # la même suite sur PostgreSQL
```

Règles du projet : [CONTRIBUTING.md](CONTRIBUTING.md). Licence MIT ; origine des données : [NOTICE](NOTICE).
