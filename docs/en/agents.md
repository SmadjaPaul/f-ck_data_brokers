# Connect your agent

[Français](../agents.md)

A personal agent (Claude Code, an assistant of yours, a script) can read your space and prepare the work over [MCP](https://modelcontextprotocol.io). It never confirms: sending is decided on the web page.

The server is off until `MCP_ACTIF=1` is set. Tool names and their messages are in French.

## One token per person

Everyone creates their own in the web interface, on the "My agents" page (`/agents`), with a name and a level. The secret is shown once; it expires after 90 days and can be cut at any time.

Address: `https://data.example.org/mcp`, "Streamable HTTP", with the `Authorization: Bearer <token>` header.

```sh
claude mcp add --transport http fantomes https://data.example.org/mcp --header "Authorization: Bearer $TOKEN"
```

Do not share a token: it opens the whole space of the person who created it, and the logbook could no longer tell who did what.

## Two levels

| Level | What the agent can do |
| --- | --- |
| Look (`lire`, default) | `etat`, `societes`, `fiche_societe`, `demandes`, `demande`, `lettre`, `notes`, `journal`, `traces`, `protection`, `comptes_en_ligne` |
| Look and prepare (`preparer`) | also: `completer_profil`, `preparer_demandes`, `ecarter_lettre`, `preparer_relances`, `preparer_suite`, `ajouter_note`, `noter_trace`, `conseiller_trace`, `importer_comptes`, `compte_pret` |

No tool confirms, sends, links a mailbox, classifies a reply, changes a setting or deletes a space. `completer_profil` adds what is missing and replaces nothing. `importer_comptes` takes service names and their sites, never an identifier or a password.

## Behind a gateway

An MCP gateway (a portal that groups several servers) is fine if it passes this service **the token of the person speaking**. A gateway with a single token for everyone gives everyone one person's space: don't do that.

The gateway sees the tokens and the content: trust it as much as the service itself. It must not add a foreign `Origin` header (refused with 403).

## Limits

- 120 calls per minute and per person, however many tokens.
- 64 KiB per request, one request at a time (no batches).
- With an OIDC directory, a token goes to sleep if the person has not signed in for 30 days. It resumes at their next sign-in.
- Stateless: no session, no cookie, no notification stream.
- The limit does not slow down guesses of unknown tokens: set one on your HTTP entry point if the service is exposed to the Internet.

## The risks

- **What the agent reads leaves the service.** Your identity, the letters and the companies' replies go to the model provider. Choose it knowingly.
- **A reply can be booby-trapped.** A company (or anyone writing to your mailbox) can slip in instructions for your agent. The service marks them as untrusted content, cuts them and tells the agent not to follow them; nothing guarantees a model will obey. What protects you: the agent has no way to send through this service.
- **Your other tools.** A tricked agent can act elsewhere (mail, browser). Give it no more than it needs.
- **Read before you confirm.** An agent at the "prepare" level can add an address to your profile or prepare useless letters.

## Later

Connecting hosted agents (from a website or an app, without copying a token) needs a built-in OAuth authorisation server. It does not exist yet.
