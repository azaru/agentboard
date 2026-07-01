# AgentBoard — Product Strategy: the inclusion layer between business & engineering for agent work

*This document defines what AgentBoard is, what it deliberately is not, how its features are classified, the
risks that could kill it, and the path to a strong, focused product. The companion
[`refactor.md`](./refactor.md) defines the architecture that serves this strategy.*

---

## 1. The bet

> **AgentBoard is where business intent becomes a checkable contract that engineering's own agents deliver
> against** — so business gains *inclusion* (it directs delivery from its own tools) and engineering keeps
> *control* (the agents are theirs; they tune, review, and merge).

It lives **where each side already works** — business in Jira/Confluence, engineering in GitHub and their
runner — and aligns them through one shared artifact: a **checkable contract** (acceptance criteria).

### What we are deliberately NOT
- **Not an agent.** Agents are a commodity that keeps improving; we sit *above* them and stay agent-agnostic.
- **Not a replacement for engineering.** Engineers own the agents, tune their behavior, and gate the merge.
- **Not a business-self-serve "citizen developer" tool.** Business initiates and clarifies; it does not ship
  unsupervised. The value is *compressing* the intent→verified-work→review cycle, not removing engineers.

---

## 2. Two personas, one shared contract

| | **Business** (PM, product, domain, compliance) | **Engineering** |
|---|---|---|
| Lives in | Jira / Confluence | GitHub / runner / CLI |
| Does | Expresses intent, answers clarify, sees the contract + status, trusts the result | **Owns & tunes the BYO agents**, configures workflow + verify, reviews & merges |
| Gains | *Inclusion* — directs delivery from its own tools without writing engineer-grade specs | *Leverage* — agents handle the checkable tail; less spec back-and-forth; only verified work to review |

The product makes **both** sides better-included in agent-driven delivery. Neither is bypassed.

---

## 3. The mechanism (the soul)

```
business intent (Jira / Confluence)
  → clarify:  the (eng-tuned) agent interrogates the ask and negotiates a CHECKABLE CONTRACT
              (acceptance criteria) — legible to business AND trusted by engineering
  → implement: BYO agent runs client-side in an isolated worktree
  → verify:    proves the work meets THAT contract + the team's baseline checks
  → review:    an engineer reviews & merges (engineering stays the gate)
  → memory:    decisions & context captured back in the team's own docs
```

- **Clarify is the soul** — the **business↔agent bridge**. Business converses in its own language and tool;
  the agent turns a fuzzy ask into an engineer-grade, checkable spec. *This is the inclusion.* "Fuzzy ask →
  checkable contract, in your tools" is valuable on its own, before a line of code is written.
- **The contract must be double-legible** — business can validate it reflects intent; engineering can trust
  it technically. This is the hardest, most important part of the product (see §8, the telephone-game risk).
- **Verify is the shared trust signal** — for business, "did I get what I asked?"; for engineering, "does it
  meet the bar before I spend review time?" It is anchored to the *contract*, not just "tests pass."
- **The code loop is backend.** The executing agent (GitHub Copilot, Claude Code, Cursor, Devin, …) is
  **engineering's, interchangeable, and tuned by them.** Business never sees it. We sit *above* the agent.
- **Engineering stays the gate.** North-star metric: PRs an engineer merges *with less review effort*, not
  more PRs to review.

---

## 4. Positioning & topology (SaaS-first; trust via topology, not deployment)

- **SaaS control plane** — the queue, run state, events, the contract, the business↔eng conversation, a
  *derived index* of memory, the dashboard.
- **Client-side runner** — git, the agent, secrets, the code, verify; pushes to the customer's **own
  GitHub**. **Code never touches our servers** (the GitHub-Actions-self-hosted-runner / Depot trust pattern).
- The beachhead already uses cloud agents, so trust is not the landing blocker. **Self-host / client-held
  index = an enterprise upsell, not the identity.** SaaS distribution + economics, without holding the code.

---

## 5. Memory & source of truth — *index, don't own*

The team's **business docs are the source of truth, wherever they already live** (a Confluence space/label, a
repo path). AgentBoard **does not own knowledge or prescribe structure** — it **indexes** what's there into a
derived, non-authoritative read-model that feeds clarify and the gates, re-synced from the source. Publishing
is *propose, not decide*: the agent **drafts** an ADR; a **human accepts it in the doc**. If AgentBoard
disappears, the knowledge stays intact. **No lock-in.**

The moat is **connective intelligence over the team's system of record** — indexed, retrieved, and enforced
in the loop — *not* custody of the data. It compounds on the **business-knowledge** side, exactly where the
bet lives: more memory → smarter clarify → fewer questions → better contracts.

---

## 6. Feature classification

`Maturity`: Solid / Built / Unexercised. **Everything below already exists and is tested** — the work is
*subtraction + sharpening*, not building.

### 🟢 Strong core — make excellent
| Feature | Role in the bet |
|---|---|
| **Clarify → `acceptance.json` contract** (#54 + #47) | **The soul.** Business↔agent bridge producing the double-legible contract. Collapse the two clarify states to one `needs-input` *mechanism*; invest hard in *question + contract quality* |
| **Business surface (Jira/Confluence) + control-plane UI** | Where business is *included* — clarify in-thread, contract + status visible. UI and Jira rise to core (business has no CLI) |
| **Verify against the contract** | The shared trust signal. `require_green_verify` is the gate that matters |
| **Human-approval gate (engineer reviews/merges)** | Engineering stays the gate — load-bearing, not optional |
| **BYO agent control — profiles, executor recipes, runner** | **Engineering's control panel.** They own and tune the agents. Keep |
| **Workflow DSL (configurable) + a strong 5-state default** `queued→running→needs-input→in-review→done\|failed` | Engine stays general (states are config, not code); ship opinionated defaults. The real simplification is fewer *action types*, not fewer states — a team can still model 7 states / two clarify phases |
| Pull-model runner (worktrees) · GitHub PR + linkage | The backend loop engineering owns |
| Jira intake (issues→queue) + comments | Business lives here → core |
| Event log · `api-client` · CLI · auth | The spine (hardened: fail-closed authz) |

### 🟣 Phase-2 moat — build after the loop is loved
| Feature | Why it compounds |
|---|---|
| **Docs/ADR indexing from the team's source of truth** (Confluence space/label and/or repo markdown) | Clarify gets smarter about *their business* → fewer, better questions. *Index, don't own.* |
| Curated context (#58/#36) + one-way ADR **draft** publish | Decisions surface where business already reads them, without us owning them |
| Delivered-context audit (#51) + verify **attestation** (#44) | Turns the contract into an **auditable trust record** for both sides |
| Semantic retrieval (#35) over docs/decisions/run evidence | *Moat-aligned* recall from the team's source of truth. Keep the retrieval loop; cut learning candidates from v1 API/UI until a new product decision earns them back |

### ✂️ Cut / park / simplify (pre-PMF, no back-compat — cheap)
| Feature | Verdict |
|---|---|
| Confluence **CMS machinery** (5-parent hierarchy #24, bidirectional round-trip sync, heavy catalog) | **Cut the CMS** — but **keep the one-way read/index path** (load-bearing: it's how business's SoT reaches the agent) **and simple draft-publish** |
| `scopeGuard` + `technical-scope.json` (#45) | **Fold into `acceptance.json`** (it *is* the contract); preserve the "no-go zones" guardrail concept for later |
| Repair loop / `repairPolicy` (#06) | **Validate, don't assume-cut** — relevant to "verified work without babysitting"; measure before deciding |
| `artifact.verify` · `documentation.publish` actions | **Cut from v1** |
| Multi-repo runner (#38) | **Park** — single-repo beachhead first |
| Policy-gate zoo (#37) | **Trim** to `require_green_verify` + human-approval (both kept) |
| Agent-profile **routing** (#42) · learning candidates (#028) · adoption metrics (#34) · mixed-currency usage | **Trim / move off the product surface** |
| Semantic-memory **eval harness** | **Move to `scripts/`** — a dev tool, not a product feature |

> Net: ~40 features → a ~14-feature strong core (+ a focused phase-2 moat). A smaller core we can make *much*
> better — and one that maps cleanly onto the architecture in [`refactor.md`](./refactor.md).

---

## 7. Go-to-market: land single-player, expand to multiplayer

A two-sided product (business **and** engineering, in different tools) cannot land both sides at once. So:

- **Land single-player on engineering** — run the team's BYO agents against the backlog with
  contract-anchored verify. This is valuable *without* business participation.
- **Expand to multiplayer** — business inclusion (intent → clarify → contract from Jira/Confluence) raises
  the ceiling and creates stickiness once engineering already trusts the loop.

Selling "business↔eng inclusion" cold is selling a two-sided product to two buyers. Enter single-player;
the inclusion is the expansion, not the entry.

---

## 8. Competitive landscape & honest risks

Because business is the user, the competitive frame is **not** GitHub Copilot (an engineer's in-GitHub tool —
to us, a *backend agent we orchestrate*). It is whoever already owns "where business lives."

| Threat | Why it matters | Level |
|---|---|---|
| **Atlassian Rovo** — native AI agents in Jira/Confluence | Atlassian is putting agents *exactly where business lives*, with distribution, the data, and the surface | 🔴 Existential |
| Linear agents · Notion AI · ClickUp Brain | Same pattern in adjacent business tools | 🟠 High |
| Devin / Copilot / Cursor agents | **Not** competitors — backend agents we orchestrate | 🟢 Allies |

**The risks that could kill this (steel-manned):**

1. **Atlassian owns the surface.** Why buy us over native Rovo? Our defense: *agent-agnostic* (Rovo's agent
   is Atlassian's; ours is the customer's, tuned by eng), the *checkable contract + verify that closes the
   loop to merged code* (a business-tool vendor doesn't touch the repo), *cross-tool*, and *engineering's
   control side*. Honest: Atlassian has distribution and will close gaps. We win only if the *full agnostic
   loop to verified, merged code* matters more than AI-in-the-ticket.
2. **Two-sided adoption.** Two buyers, two tools, two value props. Mitigation: §7 (land single-player).
3. **The telephone game / double-legible contract.** intent → clarify → contract → agent → code loses
   fidelity at each hop; a wrong contract yields confidently-wrong work that *passes verify*. The contract
   must be validatable by non-technical business *and* trusted by engineering. This is the hardest part of
   the product; if it fails, green means nothing and both sides lose trust at once.
4. **Engineering's incentive.** Eng owns the agents and the gate; if business-initiated work feels like "more
   PRs to review," eng kills it. The product must *reduce* review load, not add it.
5. **Clarify rides model progress.** Position as the *harness* (contract artifact + routing + resume + verify
   + memory), not "we ask better questions than the model" — or improving models (and Rovo) commoditize it.
6. **Buyer-vs-trust tension.** The most governance-conscious buyer may demand self-host, straining SaaS-first.

---

## 9. Kill criteria — validate fast with 3–5 design partners, before building the moat
1. Business won't engage with clarify (prefers to throw tickets over the wall) → no inclusion demand.
2. Engineering perceives business-initiated work as "more PRs to review" → killed from within.
3. The contract isn't double-legible (business can't validate / eng won't trust) → telephone game.
4. Engineers find the contract ≈ their CI and don't value it → "just CI" confirmed.
5. Atlassian Rovo covers the case "well enough" → no reason to choose us over native.
6. The memory index doesn't measurably improve clarify over time → the moat doesn't compound.
7. No single-player side lands on its own → a two-sided product with no entry point.

**Validation questions for design partners (weeks, not months):** Does the contract feel *double-legible* and
better than "a good ticket + CI"? Does clarify measurably cut wasted runs and spec back-and-forth? Which side
lands on its own? Watch **Atlassian Rovo** closely — it is the clock on this bet.

---

## 10. Path to 10/10
1. **Subtract** to the strong core (§6); keep the workflow engine general, ship a strong 5-state default.
2. **Harden the spine** — land the [architecture refactor](./refactor.md). Reliability is the floor.
3. **Make clarify excellent and the contract double-legible** — the soul. Business validates intent; eng
   trusts the spec.
4. **Land single-player on engineering** — contract-anchored verify over the backlog, GitHub end-to-end.
5. **Open the inclusion** — the business surface in Jira/Confluence, frictionless; keep eng's agent-tuning
   controls sharp.
6. **Build the moat** — index the team's docs so clarify compounds; attestation makes the contract auditable.

**Definition of 10/10:** a PM writes a fuzzy ask in Jira; the team's own agent clarifies it into a checkable
contract right there; the agent delivers against it; verify proves it meets the contract; an engineer reviews
and merges with confidence; the decision lands back in the team's own docs. Both sides are *more included*
than before — and engineering never lost control. Everything not serving that is weight we chose not to carry.
