# NICE Role Targets for v2.0.0

This page says how much of the NIST NICE framework SignalRange v2.0.0 must cover, and how it is measured.

**Edition:** NICE Framework Components, the 542 knowledge, skill and task statements in `scripts/nice-catalog.json`.
**Campaigns counted:** 1 (`nats`), 2 (`nats-eu`), 3 (`ham-sdr`) and 6 (`frontline`). Campaigns 4 and 5 and the sandboxes come in v2.1.0 and do not count.

## Targets per work role

A task counts when at least one scored objective in the counted campaigns claims it.

| Work role | Tasks in the role | Target share | Tasks needed |
|---|---|---|---|
| Network Operations | 18 | 30% | 6 |
| System Administration | 26 | 40% | 11 |
| Technical Support | 23 | 35% | 9 |
| Incident Response | 29 | 35% | 11 |
| Defensive Cybersecurity | 43 | 25% | 11 |

Data Analysis and System Testing and Evaluation have no target for v2.0.0.

## Minimum per campaign

| Campaign | Different tasks |
|---|---|
| 1 | 12 |
| 2 | 40 |
| 3 | 9 |
| 6 | 12 |

Every mission in Campaign 3 must also claim more than K0645 (reading the brief).

## When a task may be claimed

- The scored step must make the player do the task, or make the decision the task describes.
- T1567 (configure) needs a changed setting, key, filter or data load. Switching on or off, pointing an antenna or changing an analyzer view is not enough.
- A dashboard check is T0431. A written incident entry is T1241.
- A one-line debrief is not an after-action review (T1485).
- Use 1 to 3 codes per objective.

## Roles the catalog does not have

Communications security (COMSEC), operational technology and space-specific roles are not in the catalog. They are out of scope for v2.0.0, and no claim is made for them. Tasks we chose not to claim yet are in the backlog.

## How it is checked

`test/campaigns/nice-coverage.test.ts` fails when a target or minimum is missed. The numbers live in `scripts/nice-targets.json`. To see the coverage and the unclaimed tasks:

```bash
node scripts/nice-coverage.mjs --missing
```
