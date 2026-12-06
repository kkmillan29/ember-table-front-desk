# Dependency graph

Arrows mean "must merge before". Boxes in the same wave run in parallel lanes. Joins are where branches meet on `main` and the merge queue + QA gates run.

```mermaid
flowchart LR
  subgraph W0["Wave 0 — foundation (sequential)"]
    WP00["WP-00 Contracts + skeleton"]
  end

  subgraph W1["Wave 1 — parallel lanes, built against contracts"]
    direction TB
    WP01["WP-01 Config + Secret"]
    WP02["WP-02 Logger + redaction"]
    WP03["WP-03 Tenant-scoped store"]
    WP04["WP-04 Identity stub ★"]
    WP05["WP-05 Authz policy ★"]
    WP06["WP-06 Time resolution"]
    WP09["WP-09 Recipients + templates ★"]
    WP13["WP-13 QA-A rule/contract tests (test-first)"]
    WP14["WP-14 QA-B 8 checks e2e (test-first)"]
  end

  subgraph W2["Wave 2 — needs Wave 1 code"]
    direction TB
    WP10["WP-10 Outbox + transport + retry"]
    WP07["WP-07 Request service"]
  end

  subgraph W3["Wave 3 — integration"]
    direction TB
    WP08["WP-08 Clarify flow"]
    WP11["WP-11 HTTP API + server"]
    WP12["WP-12 Secret-leak guard"]
    WP15["WP-15 Docs + demo identities"]
  end

  J1{{"J1 join: platform + domain + security + time + notify"}}
  J2{{"J2 join: integrated app"}}
  GATE{{"Release gate: QA-A + QA-B green, human review of ★"}}

  WP00 --> WP01 & WP02 & WP03 & WP04 & WP05 & WP06 & WP09 & WP13 & WP14
  WP03 --> WP10
  WP09 --> WP10
  WP03 & WP05 & WP06 --> WP07
  WP10 -. "contract only (enqueue)" .-> WP07
  WP01 & WP02 & WP04 & WP07 & WP10 --> J1
  J1 --> WP08 & WP11
  WP11 --> WP12 & WP15
  WP08 & WP11 & WP12 & WP15 --> J2
  WP13 & WP14 --> GATE
  J2 --> GATE
```

## Lanes

| Lane | Packages | Folders | Joins at |
|---|---|---|---|
| Platform | WP-01, WP-02, WP-12 | `config/`, `log/`, `scripts/secret-scan.sh` | J1, J2 |
| Domain | WP-03, WP-07 | `store/`, `requests/` | J1 |
| Security ★ | WP-04, WP-05 | `identity/`, `authz/` | J1 |
| Time | WP-06, WP-08 | `time/`, `requests/clarify.js` | J1, J2 |
| Notify | WP-09, WP-10 | `notify/` | J1 |
| Integration | WP-11, WP-15 | `api/`, `README.md` | J2 |
| QA | WP-13, WP-14 | `test/contract/`, `test/checks/`, `scripts/demo.sh` | release gate |

## Critical path

`WP-00 → WP-03 → WP-10 → WP-07 → J1 → WP-11 → J2 → gate`. Everything else has slack. To shorten it, WP-07 starts against a fake `notify.enqueue` (contract only) instead of waiting for WP-10, shown as the dotted edge.

## Why QA starts in Wave 1

QA-A and QA-B write their tests from the brief and the HTTP contract before the code exists. Their tests are red at first and turn green as lanes merge. This keeps the QA tests independent of what the builders chose, and means the release gate isn't waiting for test writing at the end.

## Part 3 slice of this graph

```mermaid
flowchart LR
  F["Foundation agent: WP-00..03 (sequential)"] --> T["Agent-T: WP-06 time"] & N["Agent-N: WP-09+10 notify"] & S["Agent-S: WP-04+05 identity+authz"] & Q["QA agent: WP-14 checks, test-first"]
  T & N & S --> M{{"Lead merges T, N, S"}}
  M --> I["Integration agent: WP-07, 08, 11, 12"]
  I & Q --> G{{"QA run + Lead review → evidence"}}
```
