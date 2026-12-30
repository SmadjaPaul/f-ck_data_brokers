# Architecture

```text
navigateur ─ web ─┐
                  ├─ Espace (une personne) ─ base ─ file d'envoi ─ transport ─ SMTP
agent ─── mcp ────┘                            └──── relève ← IMAP
```

- `coeur/espace.ts` : tout ce qu'on peut faire pour une personne, et qui en a le droit.
- `coeur/file.ts` : l'envoi. L'intention est validée en base avant tout contact avec le serveur, dans la même transaction que le plafond. Après un arrêt brutal, une lettre en cours passe « à vérifier ».
- `coeur/cycle.ts` : ce qu'une réponse change.
- Le repère (`/data/repere`) compte les envois hors de la base : une base restaurée depuis une copie plus ancienne met tous les envois en pause jusqu'à une relecture, comme un repère perdu. La commande `restaurer` demande cette relecture dans tous les cas.
- `assemblage.ts` : le seul fichier qui relie les modules entre eux.
- `suivi/` : traces, gestes de protection et comptes en ligne. `connecteurs/reseau.ts` : toute connexion vers un serveur choisi par une personne.
- SQLite par défaut, PostgreSQL en option, les mêmes migrations. **Une seule copie du service.**

## Pile, vérifiée le 30 décembre 2026 sur le registre npm

Node.js 26 LTS dans l'image (24 minimum : la version 22 s'arrête en avril 2027). Hono 5, Better Auth 1.7, Kysely 0.29 (celle que Better Auth utilise), SDK MCP 2 (`@modelcontextprotocol/server`), Zod 4, Nodemailer, ImapFlow, PostalMime, Vitest et fast-check. TypeScript reste en 6.0 : `typescript-eslint` n'accepte pas encore la version 7. Versions exactes dans `package.json` et le verrou.
