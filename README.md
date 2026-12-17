# paseo-git-commander

A [Paseo](https://paseo.sh) plugin that puts fetch, pull, push and sync in a dropdown in the workspace header. [OVERVIEW.md](OVERVIEW.md) describes what it does and how Sync keeps your work safe.

## Install from this folder

```bash
npm install
paseo plugin install "$PWD"
```

Plugins must be enabled on the daemon. They are trusted code with no sandbox.

## Develop

```bash
npm run typecheck
npm test
paseo plugin reload git-commander
```

The tests run real Git against throwaway repositories in the temp folder.

| Path | What it holds |
| --- | --- |
| `index.client.tsx` | Header buttons, settings screen and Command Center items |
| `index.server.ts` | Request handlers and auto-fetch start-up |
| `client/` | The dropdown |
| `server/git.ts` | The only file that runs Git |
| `server/sync.ts` | Pull, push, sync and conflict checks |
| `server/message.ts` | Generated commit messages |
| `server/models.ts` | Which provider and model writes them |
| `server/jobs.ts` | Keeps requests alive past Paseo's 30-second limit |
| `shared/` | Request contracts and settings |
