# Chasse aux fantômes

Vos données traînent chez des sociétés que vous ne connaissez pas. Ce service, à héberger chez soi, aide chaque personne d'une maison à les faire effacer.

1. Il prépare les lettres (RGPD).
2. Vous relisez et confirmez. **Rien ne part sans vous.**
3. Il envoie, lit les réponses et prépare les relances.

Votre agent personnel peut préparer le travail par MCP. Il ne confirme jamais.

Il aide aussi à retrouver ses traces publiques, à se protéger par petits gestes et à donner une adresse différente à chaque site.

> Jeune et jamais encore essayé avec une vraie boîte mail ni un vrai annuaire. Commencez par une ou deux sociétés. Suite : [feuille de route](docs/feuille-de-route.md).

- [Installer](docs/installer.md), avec Docker ou Kubernetes
- [Relier son agent](docs/agents.md)
- [Sécurité](SECURITY.md) : ce qui est protégé, et ce qui ne l'est pas
- [Radar](docs/radar.md) et [prévention](docs/prevention.md)

**In English:** a self-hosted service that helps a household exercise its GDPR rights against data brokers. It drafts the letters, each person confirms every one of them, then it sends, reads replies and prepares follow-ups. Personal agents can prepare work over MCP but can never confirm. The interface is in French for now.

## Développer

Node.js 24 ou plus.

```sh
npm ci
npm run verifier
TEST_POSTGRES=postgres://postgres@localhost/postgres npm test   # la même suite sur PostgreSQL
```

`npx tsx outils/navigateur.ts [dossier]` essaie chaque écran dans un vrai navigateur (Playwright, à installer à part).

Règles du projet : [CONTRIBUTING.md](CONTRIBUTING.md). Licence MIT ; origine des données : [NOTICE](NOTICE).
