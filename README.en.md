# Ghost Hunt

**English** · [Français](README.md)

Companies you have never heard of hold data about you. This service, which you host yourself, helps each person in a household get it erased.

1. It drafts the letters (GDPR).
2. You read them and confirm. **Nothing is sent without you.**
3. It sends them, reads the replies and prepares the follow-ups.

Your personal agent can prepare the work over MCP. It never confirms.

It also helps you find your public traces, protect yourself with small habits and give each website a different address.

The interface is in French and English; French is the reference. The letters follow the company's language, not the interface's. Commands, logs, agent tools and company records are in French.

> Young, and never yet tried with a real mailbox or a real directory. Start with one or two companies. Next: [roadmap](docs/feuille-de-route.md) (in French).

- [Install](docs/en/install.md), with Docker or Kubernetes
- [Connect your agent](docs/en/agents.md)
- [Security](SECURITY.md): what is protected, and what is not (in French)
- [Radar](docs/radar.md) and [prevention](docs/prevention.md) (in French)

## Develop

Node.js 24 or later.

```sh
npm ci
npm run verifier
TEST_POSTGRES=postgres://postgres@localhost/postgres npm test   # the same suite on PostgreSQL
```

`npx tsx outils/navigateur.ts [folder] [fr|en]` tries every screen in a real browser (Playwright, installed separately).

Project rules: [CONTRIBUTING.md](CONTRIBUTING.md) (in French). MIT licence; origin of the data: [NOTICE](NOTICE).
