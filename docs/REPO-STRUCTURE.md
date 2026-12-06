# Repo structure and ownership

One module = one folder = one owning lane. An agent's brief names the folders it may write. Everything else is read-only for it.

```
front-desk/
├── CLAUDE.md                     # = AGENT-RULES.md (agents read this first)        owner: Lead
├── CODEOWNERS                                                                       owner: Lead
├── README.md                     # how to run, demo identities                      owner: Lead
├── package.json                  # scripts only; no runtime dependencies            owner: Integrator
├── .env.example                  # variable NAMES only                              owner: Lead
├── .gitignore                    # .env, *.log, delivery-log/                       owner: Lead
├── fixtures/solution-architect/
│   ├── brief.md                  # Appendix A, verbatim — READ-ONLY                 owner: Lead
│   └── seed.json                 # Appendix B, verbatim — READ-ONLY                 owner: Lead
├── handoffs/                     # one <package-id>.md per agent (no shared file)    owner: each agent
├── docs/
│   ├── ARCHITECTURE.md, WORKPLAN.md, DAG.md, checks.md, briefs/                     owner: Lead
├── src/
│   ├── errors.js                 # HttpError                                        owner: Platform lane
│   ├── config/                   # loadConfig, Secret                               owner: Platform lane
│   ├── log/                      # structured logger + redaction                    owner: Platform lane
│   ├── store/                    # tenant-scoped repositories, atomically()         owner: Domain lane
│   ├── identity/                 # X-Demo-User stub → Actor                         owner: Security lane ★
│   ├── authz/                    # check(actor, action, resource)                   owner: Security lane ★
│   ├── time/                     # resolveLocalTime, formatForZone                  owner: Time lane
│   ├── requests/                 # create / clarify / decide, state machine         owner: Domain lane
│   ├── notify/
│   │   ├── recipients.js         #                                                  owner: Notify lane ★
│   │   ├── outbox.js             # enqueue (idempotent), deliver, retry             owner: Notify lane
│   │   ├── transport-stub.js     # local delivery log; honours notification_enabled owner: Notify lane
│   │   └── templates.js          # fixed message text, minimum fields               owner: Notify lane
│   └── api/
│       ├── routes.js             # route table only                                 owner: Integrator
│       └── server.js             # createApp(), HTTP server                         owner: Integrator
├── test/
│   ├── helpers.js                # freshStore() (foundation), freshApp() + call() (integration)
│   ├── unit/<module>/*.test.js   # written by the lane that owns <module>
│   ├── contract/*.test.js        # module-boundary tests from ARCHITECTURE §4       owner: QA lane
│   └── checks/*.test.js          # the 8 required checks, end to end                owner: QA lane
└── scripts/
    ├── demo.sh                   # curl walkthrough of the 8 checks                 owner: QA lane
    └── secret-scan.sh            # pre-commit grep for credential patterns          owner: Platform lane
```

★ = security-sensitive. Any change needs a human reviewer, even if all tests pass.

## Ownership rules

| Rule | Detail |
|---|---|
| Write only inside your folders | Named in the brief. Touching anything else is a failed task, even if it works. |
| Cross-module calls go through `index.js` | No deep imports (`../store/requests-repo.js`). This keeps contracts the only coupling. |
| Contracts (ARCHITECTURE §4) change only through the Lead | An agent that needs a contract change stops and commits a `handoffs/<package-id>-contract-change.md` request. |
| Shared files have one owner | `package.json`, `src/api/routes.js`, `CODEOWNERS` belong to the Integrator. Agents ask; they do not edit. |
| Tests live beside ownership | A lane writes unit tests for its module. Only the QA lane writes `test/contract` and `test/checks`, so builders do not grade themselves. |
| Fixtures are frozen | `fixtures/solution-architect/*` is never edited. Demo changes (e.g. toggling a destination) happen through the API at runtime and are documented. |

## Branches and worktrees

- `main` is protected: merges only by the Integrator, after tests + QA + human gate.
- One branch per work package: `agent/<lane>/<package-id>` (e.g. `agent/notify/wp-07-outbox`), each in its own git worktree.
- Branches are short-lived (one package) and rebased on `main` before merge.

## Who owns what (humans)

| Role | Owns |
|---|---|
| Lead | Architecture, contracts, `CLAUDE.md`, fixtures, final merge gate for ★ folders |
| Engineer 1 — Integrator | `api/`, `package.json`, merge queue, rebases |
| Engineer 2 — Security reviewer | Reviews every change to `identity/`, `authz/`, `notify/recipients.js` |
| Engineer 3 — QA owner | QA agents, `test/contract`, `test/checks`, evidence |
