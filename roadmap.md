# AgentBoard — Strategy & Roadmap

Fecha: 2026-06-25
Estado: estrategia actualizada tras la implementacion de `roadmap/00`-`roadmap/16`.
Acompaña a `.agents/decisions.md` (decisiones firmes) y `.agents/tech_debt.md`
(deuda). Este archivo es **estrategia**: qué construir, qué comprar/delegar y qué
NO construir, para no malgastar esfuerzo y exprimir la idea.

---

## 0. TL;DR — la decisión estratégica

1. **No, n8n no puede hacer "lo mismo".** n8n es *glue* sin estado: por diseño "no
   retiene contexto entre ejecuciones" y "no da autonomía a nivel de agente". Lo que
   define a AgentBoard —agentes de código aislados en worktrees, larga duración, con
   leasing, como *workers* de un workflow con estado— es exactamente donde n8n es malo.
2. **Pero el bucle "ticket → sandbox → PR" ya es _commodity_.** GitHub Copilot coding
   agent es GA (mar-2026); Devin, Cursor Background Agents y Jules lo ofrecen. Ese bucle
   **ya no es un moat**. Pulirlo como si lo fuera es malgastar esfuerzo.
3. **El _wedge_ de AgentBoard (BYO-agent + self-hosted + governance) ya está disputado**
   por players financiados: **Tembo** ("tu elección de Claude Code/Codex/Cursor/Amp, sin
   lock-in, audit trails y governance") y **Coder Agents** (model-agnostic, on-prem). No
   estás solo en esa colina.
4. **El espacio en blanco real es la intersección que nadie posee del todo:** un workflow
   **con estado** *clarify → spec → build → **verify*** donde humanos y cualquier agente
   BYO son *workers* intercambiables, **anclado en la memoria del proyecto** (ADRs/docs)
   y con **gates de calidad de especificación**. Esa es la tesis del template
   (`software-team.yaml`): *"badly-specified tickets are the bottleneck, not dev speed."*
5. **El mayor error interno hasta ahora es sobre-invertir en _plumbing_** (outbox, sync,
   mirror: decisiones #14,#15,#28,#29,#30). Eso es _commodity_ que n8n/Temporal regalan.
   La novedad real —runner + workflow + memoria— está infra-invertida en comparación.

**La apuesta (una sola frase):** *No "otro bot de ticket→PR", sino el plano de control
de un SDLC con estado, verificable y anclado en memoria, sobre tu propio stack y tus
propios agentes.*

---

## 0b. ¿Sigue siendo SaaS? — Sí: SaaS de *control plane*, ejecución en el *data plane* del cliente

"Self-hosted" en este doc **no** significa "dejar de ser SaaS". Significa *dónde corre la
ejecución*, no el modelo de negocio. El patrón estándar de la infra-dev moderna (GitHub
Actions + self-hosted runners, Temporal Cloud + workers, Coder, GitLab runners) resuelve la
tensión con un split:

| Plano | Qué incluye | Dónde vive | Modelo |
|---|---|---|---|
| **Control plane (el cerebro)** | Workflow engine, dominio task/run, memoria, governance, dashboards, API, multi-tenancy | **Hosteado por ti** | **SaaS, suscripción** |
| **Data/execution plane** | Runner (toca código + git auth), agente BYO, n8n con creds de provider | **Infra del cliente** | Desplegado por el cliente |

Ya está implícito en la arquitectura: el runner es dueño de la git auth del host (#28) y no
lleva secretos — está *pensado* para vivir junto al código del cliente, no en tu cloud. Tres
topologías, de menos a más control del cliente:

1. **SaaS gestionado incluida la ejecución** ("nosotros corremos tu agente"): onboarding
   trivial, pero intensivo en capital, head-on con Devin/Copilot y **excluye al beachhead
   regulado**. → es el `executorType: managed` que el roadmap aparca (§5 #9).
2. **SaaS de control plane + runner del cliente (híbrido)** ★ *recomendado por defecto*:
   vendes SaaS (control plane, recurrente), el cliente despliega un runner (como un GH
   Actions runner). Es el moat (residencia de datos, BYO-agent, BYO-creds), bajo capital, y
   encaja con el ICP regulado. **Sigue siendo SaaS.**
3. **On-prem completo** (el cliente corre también el control plane, air-gapped): opción
   *enterprise* posterior, **otro GTM** (licencia/soporte, no SaaS). No confundir con la #2.

**Orientación:** #2 como default (es SaaS), #3 como opción enterprise más adelante, y lejos
de #1 como prioridad. La fricción a domesticar es la *onboarding del runner* (Fase 0/4), no
una razón para devolver la ejecución a tu cloud.

### El runner toma dos formas (misma API, mismo cliente)
El runner = **transporte/ciclo de vida** (claim del lease, fetch del work-item, reportar) +
**ejecución** (el agente, ya externo). Sobre el mismo `api-client` hay dos front-ends:

| Forma | Dispara | Topología | Fricción adopción |
|---|---|---|---|
| **Skill (CLI) en el agente del dev** (Claude Code, Codex, Cursor) | Humano + agente, interactivo | Atendido, máquina del dev | **Casi cero** — `agentboard next --claim` → trabajar → `done`. Realiza "workers: human\|agent" (#3). |
| **Daemon headless** (proceso/CI con service account) | Poll loop autónomo | No atendido, infra del cliente | Media — instalar un proceso (estilo GH Actions runner) |

**CLI primero, MCP opcional/después.** El agente ya tiene shell; un CLI es más simple y universal
que un MCP server, y **el flujo atendido ya existe**: `agentboard next --claim --ttl` hace claim
atómico + trae contexto; `claim <key>` renueva; `done`/`release`/`context` existen. La orquestación
atendida es un **skill** (prosa que llama al CLI — ver `templates/skills/agentboard/SKILL.md`), no
un runtime nuevo; el daemon headless es ese mismo CLI/cliente en un loop. MCP queda como azúcar
posterior si un host lo pide.

**Claiming = BYO salvo el arbitraje.** El servidor arbitra la propiedad (SKIP LOCKED, innegociable
por correctitud). El cliente elige el TTL (`--ttl`) y, si quiere, renueva (re-llamar `claim`).
**Camino fácil: TTL largo y CERO refresh** — eliges un TTL mayor que el trabajo esperado y no
renuevas; el refresh solo importa en runs largos no atendidos (lo hace el daemon, opcional). En
modo atendido **no hay commit/push/pr-open**: el dev hace su git normal y el webhook `pull_request
opened` (#28) mueve la task a `review`. La aislación por worktree solo hace falta en el caso
headless concurrente.

---

## 1. Qué es AgentBoard hoy (anclado en el código)

Capa de orquestación multi-tenant (`org → project`) que corre agentes de código como
*workers* intercambiables sobre un workflow con estado. La espina dorsal:

| Pieza | Dónde | Madurez |
|---|---|---|
| Modelo canónico `project → task → run → context/comments/decisions` | `core/src/types.ts` | Sólido |
| Máquina de estados por proyecto (DSL YAML, validación de alcanzabilidad) | `core/src/config.ts` | Sólido pero **deliberadamente simple** (5 acciones, sin ramas/loops) |
| Trigger de run al entrar a un estado (`onEnter.runWorkflow`) | `core/src/policy.ts` | Sólido; dedup por evento |
| Runner distribuido pull-model: worktree git aislado, lease, commit+push | `runner/src/run.ts` | **El moat real**; ~320 líneas, limpio |
| Memoria/contexto por run (docs + decisiones + tareas similares + caché) | `core/src/application/contextOrchestrator.ts`, `core/src/semanticMemory.ts` | Semántica inicial con pgvector + fallback lexical; cubierta por integración DB-backed |
| Pipeline clarify→spec (perfiles `business-clarifier`/`technical-clarifier`) | `core/src/agentProfiles.ts`, `templates/software-team.yaml`, `core/src/acceptance.ts` | Produce `refined-spec.md`, `tech-spec.md` y `acceptance.json`; verify inicial implementado |
| Outbox retryable (comment mirror, doc publish, PR open) + dead-letters | `runUseCases.ts`, `outboxIssues.ts` | **Sobre-construido** para lo que aporta |
| SDK de adapters por capability (work_items, docs, source_control, context, webhooks…) | `core/src/adapters.ts` | Diseño extensible y bueno |
| API tipada + CLI + UI + SSE de eventos | `api-client`, `cli`, `server/public` | Funcional, MVP |

**Dos hechos arquitectónicos decisivos:**
- **El agente de codegen es externo (BYO); AgentBoard, si conviene, sí puede llamar a un LLM.**
  El agente que escribe código es 100% externo: `spawn('sh', ['-c', cmd])`
  (`runner/src/run.ts`), así que AgentBoard es *agent-agnostic* para el codegen → fortaleza
  (BYO). La ejecución gestionada cloud ya no es contrato: `managed` se eliminó y el único executor
  soportado es `remote_worker` (decisión #31). Esto **no** significa "no usar LLMs": el control plane puede llamar a modelos
  como herramienta donde aporten (embeddings/memoria, scoring de verificación, juicio de specs),
  preferentemente vía endpoint **BYO/self-hosteable** para preservar la residencia de datos del
  ICP regulado. Lo que NO construimos es un modelo fundacional ni un agente de codegen propio.
- **El bucle de calidad ya tiene un cierre MVP.** `artifact.verify`, criterios de aceptación
  estructurados, repair loop, `decision.check` bloqueante y policy gates existen en core. Lo que
  sigue sin poder darse por probado en esta sesión es la verificación DB-backed completa y el impacto
  sobre proyectos reales del ICP.

---

## 2. La pregunta de n8n, respondida con precisión

n8n (Community, self-host, AI Agent node sobre LangChain, Code node JS/Python) **sí**
puede sustituir el *plumbing*. **No** puede ser el producto. Por capacidad:

| Capacidad | ¿n8n puede? | Veredicto |
|---|---|---|
| Ingesta de webhooks Jira/GitHub | ✅ Nativo | **Que lo haga n8n** si simplifica |
| Comment mirror / publicar docs / abrir PR vía API | ✅ Nodos + retries + error workflows | **Commodity**; dejaste de exprimir tiempo aquí |
| Reintentos / dead-letters / polling sync | ✅ Queue mode | **Commodity** (lo hand-rolleaste: #28–#30) |
| Llamar a un LLM con tools | ✅ AI Agent node (límite iter. = 10 por defecto) | Empate, irrelevante para el moat |
| **Worktree git aislado por tarea + agente de larga duración (horas)** | ❌ Execute Command corre en el host de n8n; ejecuciones cortas | **Solo AgentBoard** |
| **Cola pull con lease/claim (`FOR UPDATE SKIP LOCKED`), human+agent intercambiables** | ❌ Sin modelo de dominio ni leasing | **Solo AgentBoard** |
| **Runners distribuidos con auth git del host** | ❌ Ejecución centralizada | **Solo AgentBoard** |
| **Máquina de estados de dominio con gates y validación** | ❌ El grafo de n8n es la automatización, no un estado de tarea | **Solo AgentBoard** |
| **Memoria de proyecto persistente como contexto (ADRs/docs/tareas similares)** | ❌ "stateless, no retiene contexto entre ejecuciones" | **Solo AgentBoard** |
| Modelo de dominio + RBAC + multi-tenancy + contrato tipado | ❌ n8n no tiene modelo de dominio | **Solo AgentBoard** |

**Conclusión:** n8n podía ser tu *fontanería*, nunca tu producto. El "tiempo malgastado"
no es la idea — es haber **reconstruido a mano la capa commodity** en lugar de ensanchar
lo único que n8n (y Zapier/Make) no pueden tocar.

---

## 3. Mapa competitivo (3 capas)

### Capa A — Motores de orquestación genéricos (la alternativa de "comprar el plumbing")
n8n, **Temporal**, Inngest, Trigger.dev, Windmill. Durabilidad, reintentos, scheduling,
estado de workflow listos para usar. **No** entienden de tareas/PRs/agentes de código.
→ *Candidatos a "buy" para la fontanería, no competidores de producto.*

### Capa B — Productos de agente de código "ticket → PR" (el bucle commodity)
| Producto | Trigger | Ejecución | Agente | Self-host / BYO |
|---|---|---|---|---|
| GitHub Copilot coding agent (GA mar-2026) | GitHub Issue assignment | GitHub Actions (cloud) | Modelo GitHub | ❌ (solo GitHub) |
| Devin (Cognition, muy financiada) | Slack/Linear/Jira | Cloud sandbox, sub-agentes, "validated PRs" | Devin (propietario) | ❌ |
| Cursor Background Agents / Jules / Codex Cloud | Tag Slack/Jira/IDE | Cloud | Propietario | ❌ |

→ Estos **definen el bar de UX y de "PR validado"**. AgentBoard **no debe competir en el
bucle crudo**: debe asumirlo como table-stakes y ganar por encima (workflow/memoria/
verificación/governance/BYO).

### Capa C — El _wedge_ directo: orquestación BYO-agent + governance (¡ya disputado!)
| Producto | Posicionamiento | Solapa con AgentBoard | Lo que NO hacen (tu hueco) |
|---|---|---|---|
| **Tembo** | Corre tu elección (Claude Code/Codex/Cursor/OpenCode/Amp), sin lock-in, multi-repo, audit/governance | **Mucho** | Workflow con estado clarify→spec→**verify**; memoria de proyecto como contexto de 1ª clase |
| **Coder Agents** | Model-agnostic, agentes en tu **propia infra**, control de datos | Self-hosted/BYO-infra | Modelo de dominio de SDLC + gates de spec |
| Control planes genéricos (Lyzr, Copilot Studio, Agentforce) | Plano de control multi-agente de empresa | Governance | Nada específico de SDLC/código |

**Lectura honesta:** tu *wedge* es real pero **estrecho y con competencia financiada**.
La ventana se está cerrando. La diferenciación tiene que ser **profundidad de workflow +
verificación + memoria**, no "otro runner con auditoría".

---

## 4. Posición estratégica: Commodity / Disputado / Espacio en blanco

```
COMMODITY (no diferenciar aquí; minimizar inversión)
  └─ Webhook ingest · comment mirror · doc publish · PR open · retries/outbox · sync

DISPUTADO (necesario, pero no es tuyo; diferénciate DENTRO)
  └─ Runner BYO-agent · self-hosted · audit/governance         [Tembo, Coder]
  └─ Bucle ticket→PR                                            [Copilot, Devin, Cursor]

ESPACIO EN BLANCO (INVERTIR — exprimir la idea)
  └─ Workflow con estado clarify → spec → build → VERIFY
  └─ Humanos + agentes como workers intercambiables con gates
  └─ Memoria de proyecto (ADRs/docs/tareas) como contexto semántico
  └─ "PR validado contra criterios de aceptación", no solo "PR abierto"
```

---

## 5. Build · Buy · Kill

| # | Área | Veredicto | Por qué |
|---|---|---|---|
| 1 | Outbox / retries / dead-letters / scheduler | **FREEZE (cap it)** | Funciona; es commodity. Congelar inversión. Antes de añadir un 4º tipo de job a mano, adoptar una job lib **Postgres-native** (graphile-worker/pg-boss/River) que respeta #8; Temporal/Inngest solo si se supera Postgres del todo (eso **revisaría** #8, no lo respeta). |
| 2 | Webhook ingest + provider sync glue | **FREEZE** | Suficiente. No pulir. |
| 3 | Runner (worktree, lease, commit/push) | **KEEP, harden** | Es el moat técnico. Endurecer (timeouts, cancelación, límites de recursos), no expandir alcance. |
| 4 | **Verificación / criterios de aceptación** | **BUILD (prioridad 1)** | Cierra el bucle de la tesis; sube al bar de "validated PR". Hueco vs. todos. |
| 5 | **Pipeline spec estructurada (clarify→spec)** | **BUILD (prioridad 1)** | Ya medio-hecho; hacerlo estructurado y medible. Es *la* tesis. |
| 6 | **Memoria semántica (embeddings/pgvector)** | **BUILD (prioridad 2)** | Implementada como pgvector + fallback lexical/`ILIKE`. La memoria de proyecto es el diferenciador vs. tools sin estado y vs. agentes que solo ven el repo. |
| 7 | Profundidad BYO-agent (Claude Code/Codex/Cursor/OpenHands como perfiles) | **BUILD (prioridad 3)** | Iguala el "no lock-in" de Tembo, pero con tu workflow+memoria encima. |
| 8 | Governance/control plane (dashboards, audit, policy) | **BUILD (prioridad 4)** | El envoltorio que justifica "plataforma" para empresa. |
| 9 | Ejecución gestionada en cloud ("nosotros corremos el agente") | **KILL / defer** | Intensivo en capital; head-on con Devin/Copilot/Cursor; tira por la borda el moat self-hosted/datos. Quitar o marcar el stub `managed`. |
| 10 | Constructor visual de workflows tipo n8n | **KILL** | Perderías. El DSL con estado es tu fuerza, no un canvas genérico. |
| 11 | **Modelo fundacional / agente de codegen propio** | **KILL** | No construyas tu propio modelo ni tu agente de código (es el juego de Devin/Claude Code); mantente BYO en el codegen. Llamar a un LLM como **herramienta** del control plane (embeddings, scoring, juicio) sí está permitido y es útil. |
| 12 | Carrera de paridad de triggers Slack/IDE | **MINIMAL** | Table-stakes; haz lo mínimo, no lideres con esto. |

---

## 5b. Trim & Integrate — encoger AgentBoard a su núcleo irreducible

El final lógico del análisis: **encoger AgentBoard a lo que nadie más puede ser y enchufar
herramientas que ya funcionan en todo lo demás.** Dos matices de senior:

- **El valor está sobre todo en lo que NO construyes de aquí en adelante**, no en reescribir
  el plumbing que ya funciona. Reescribir código correcto para "integrar una herramienta"
  puede ser, en sí mismo, el esfuerzo malgastado. **Trim ≠ rewrite.**
- **Regla del corte:** reemplaza lo *genérico*, conserva lo *específico de dominio* — aunque
  el dominio parezca fontanería. Si lo entregas a una dependencia, entregas tu diferenciación.

### Mapa por capa: qué es núcleo y qué se integra

| Capa | ¿Núcleo irreducible? | Acción | Herramienta que ya funciona |
|---|---|---|---|
| Máquina de estados / workflow con gates | **SÍ — el moat** | Mantener a mano | — (no la entregues a Temporal/n8n) |
| Worker-claim loop (lease, SKIP LOCKED, worktree) | **SÍ — el moat** | Mantener; endurecer | — |
| Memoria/contexto: orquestación | **SÍ** | Mantener | — |
| Memoria: primitiva de retrieval | No | Integrar | **pgvector** + API de embeddings (respeta #8) |
| Provisión de entorno/sandbox | No | Integrar (no construir) | devcontainers / Coder / Dagger |
| Ejecución del agente (local) | No (ya externo) | Integrar BYO | Claude Code / Codex / Cursor CLI / OpenHands |
| Ejecución *cloud* (delegar el run entero) | No | Integrar como executor | Devin / Copilot coding agent **como backend pluggable** |
| Outbox: enqueue transaccional | **SÍ (corrección)** | Mantener tablas en tx | — (no lo muevas fuera de Postgres) |
| Outbox: motor de retry/dead-letter/poll | No | Congelar; si crece, integrar | job lib **Postgres-native** (River/graphile-worker/pg-boss) — *no* Temporal/Redis bajo #8 |
| Connectors long-tail (breadth de providers) | No | Embeber capa unificada server-side | **Nango self-hosted** (o Merge) — transparente, cero install del cliente |
| Mapeo estado externo→lógico, dedup, soft-delete | **SÍ (dominio)** | Mantener en core | — |
| RBAC / multi-tenancy / contrato tipado | **SÍ (dominio)** | Mantener | — |

### La versión fuerte de tu instinto
Convierte a los **competidores y a las plataformas de integración en capas enchufables**:
- **Ejecución como BYO, incluido cloud:** un `executorType` que *delega* el run a Devin o
  Copilot coding agent y solo trackea/verifica el resultado. AgentBoard pasa a ser el *cerebro*
  (workflow + memoria + verify + governance) y la ejecución es 100% intercambiable — incluso
  usando a tus competidores como músculo.
- **Integraciones como dependencia transparente:** no escribas 200 adapters ni hagas que el
  cliente instale nada. La amplitud del long-tail la da una **capa de integración unificada
  embebible** (Nango self-hosted / Merge) *dentro de tu control plane*; tu SDK de adapters
  (`core/src/adapters.ts`) se reserva para los providers de 1ª clase con context+catalog.

Resultado: AgentBoard encoge a su núcleo irreducible — **el dominio de un SDLC con estado,
verificable y anclado en memoria, más el bucle worker-claim** — y todo lo demás es integración.

### Decisión: integraciones sin fricción — server-side y transparentes (n8n NO en el camino crítico)
Restricción dura: **el cliente no instala ni configura herramientas de integración** — eso
mata la adopción. Por tanto la integración es **server-side y transparente**, no un tool que
el cliente despliega. El seam interno sigue siendo *síncrono vs. asíncrono*: un adapter hace 4
cosas y solo 2 pueden delegarse a una capa de integración genérica.

| Capability del adapter | ¿Delegable a capa genérica? | Por qué |
|---|---|---|
| Inbound (webhook → crear/mover task) | ✅ | Async; entra por la API pública project-scoped. |
| Outbound (mirror / publish / open PR) | ✅ | Async; sale por el target genérico `external_webhook` del outbox (firmado). |
| **Context-gather** (leer provider durante un run) | ❌ | Síncrono, hot-path de `getWorkItem`, tipado — y **es el diferenciador (memoria)**. |
| **Catalog/discover** (onboarding wizard) | ❌ | Síncrono, dentro del flujo de UI. |

→ Los first-class quedan en propio porque aportan *context-gather + catalog*, justo lo que una
capa genérica no da. La cola larga real (~6-10 providers, no 50) se cubre así, **sin install
del cliente**:

| Capa | Qué da | Dónde corre | Fricción cliente |
|---|---|---|---|
| **First-class adapters** (Jira/GitHub/Confluence; +Linear/GitLab cuando se pidan) | inbound + outbound + **context + catalog** | Tu control plane | **Cero** |
| **Capa unificada embebible** (Nango self-hosted / Merge) | breadth de cientos de APIs, OAuth + token refresh | Tu control plane | **Cero** (cliente pulsa "Conectar X") |
| **API pública abierta** | que terceros integren lo exótico | — | El que quiera, por su cuenta |
| **n8n / Make / Zapier** | interop para quien YA lo tiene | Del cliente | Opcional, **nunca requerido ni hosteado por ti** |

**Principio de credenciales (lo que preserva el moat):** el moat es que el *código* y la
*ejecución del agente* viven en el runner del cliente — **no** dónde vive un token de Jira.
Creds de ticketing/metadata (Jira/Linear/Confluence) cifradas en tu control plane (#4, ya es
así) son SaaS normal y aceptables para el ICP regulado; la auth que toca código se queda en el
runner (#28). Por eso puedes correr integraciones server-side y transparentes sin romper "tu
código nunca sale de tu infra". **Lo único que el cliente instala es el runner.**

> **Nota de selección de vendor (jun-2026):** **Nango** sigue siendo buen default (OSS Elastic
> v2, self-host por residencia, code-first, MCP integrado, soporte first-class de Claude
> Code/Cursor). *Caveat:* el self-host **gratis** cubre solo auth+proxy; **syncs/webhooks/MCP
> exigen Enterprise self-hosted** (licencia anual) o Cloud → entra como deal Enterprise, no como
> infra OSS gratis. Shortlist a evaluar (hay entrantes nuevos): **Unified.to** (440+ conectores,
> MCP), **Truto** (MCP, residencia), **Apideck** (MCP OSS, pass-through), **Composio**
> (AI-agent-native), **Merge Ticketing** (rápido/hosted, esquema fijo, ~$650/mo). Decisión **no
> bloqueante**: el seam neutro (API inbound + `external_webhook` + context/catalog in-house) va
> primero; el vendor se enchufa después.

### Tres trampas del "integrar lo que ya funciona"
1. **Sacar el enqueue transaccional del outbox** → pierdes la garantía exactly-after-commit
   (#14). Mueve el *motor* de retry, nunca el *enqueue*.
2. **Entregar la máquina de estados a Temporal/n8n** → la vuelves genérica y regalas el moat.
3. **Impuesto de integración:** cada herramienta es una dependencia operativa, un salto extra
   y una versión que mantener. Integrar no es gratis; hazlo solo donde la herramienta sea
   claramente mejor *y* la costura sea limpia. Para 3 providers, n8n-as-ingestion aún no
   compensa; para 20, sí.

---

## 5c. Modelo de negocio: cómo se monetiza y se vende

El doc tiene el *wedge de producto*; falta hacer explícito el *wedge comercial*. Es SaaS de
control plane (§0b), pero "suscripción" no es un modelo hasta que se define **métrica de valor,
motion de venta y moat de negocio**.

### Métrica de valor — qué se cobra (y qué NO)
- **Cobrar por *proyecto activo* + *capacidad de ejecución* (seats humanos / concurrencia de
  runners), no por run.** Razón de negocio: el per-run **penaliza justo el bucle verify→repair
  (Fase 1) que quieres que usen**, y bajo BYO-agent (#28, #11) **tú no pagas la inferencia** —
  cobrar por run sería cobrar por un coste que no soportas y desincentivar tu propia tesis.
- **Anclaje de precio:** Devin ~$500/mo (o ~$2,25/ACU); Copilot coding agent ~$19–39/seat/mo;
  Cursor/Tembo por seat. AgentBoard no compite en precio del *bucle crudo* (commodity): cobra
  por **el control plane** (workflow + memoria + verify + governance), que es lo escaso.
- **Empaquetado:** tier **Team** (control plane gestionado + runners del cliente, self-serve) →
  tier **Enterprise** (on-prem/air-gapped, SSO, RBAC/audit, residencia de datos, soporte).

### Motion de GTM — land & expand (ya está latente en las dos formas del runner, §0b)
| Fase | Forma del runner | Motion | Comprador | Fricción |
|---|---|---|---|---|
| **Land** | Skill (CLI) en el agente del dev | **PLG bottom-up** — `agentboard next --claim` realiza la fricción "casi cero" de §0b | Dev / tech lead | Casi cero (free/low tier) |
| **Expand** | Daemon headless + governance + on-prem | **Sales-led** | Plataforma / Seguridad / Compliance | Media-alta (ACV alto) |

El ICP regulado (§0.4, §9) **no puede** mandar código a Devin/Copilot cloud: su *willingness-to-pay*
la dispara **compliance y residencia de datos**, no la velocidad cruda. Por eso el tier Enterprise
self-hosted (§0b topología #2/#3) es donde vive el ACV alto, y el PLG del CLI es el canal de entrada
de bajo coste hacia esas cuentas.

### Moat de negocio — coste de cambio, no solo diferenciación de producto
La "memoria del proyecto" (ADRs/docs/decisiones/tareas similares — §2, §4) no es solo un
diferenciador de producto: **es data gravity**. Cuanto más se usa un proyecto, más memoria y
trazabilidad del "por qué" (§2.2) se acumulan en tu control plane → **el coste de cambiar crece
con el tiempo**. Un tool de ticket→PR sin estado, o un agente que solo ve el repo, no puede
replicarlo. Ese es el activo que convierte un *wedge* estrecho (§3 Capa C) en defensa duradera.

### Hitos de negocio (verify comercial, no solo técnico)
- **B1.** ≥3 design partners del sector regulado usando el flujo atendido (CLI land). *Verify:*
  proyectos reales con memoria acumulándose, no demos. Ejecutable e instrumentado en la épica
  `roadmap/16` (skill CLI endurecido + endpoint de adopción que separa uso atendido real de demo).
- **B2.** ≥1 piloto **de pago** self-hosted que valide que "regulado/self-hosted paga" (cierra el
  riesgo §8.4). *Verify:* contrato firmado con métrica de valor por proyecto/runner, no por run.
- **B3.** Evidencia de **land→expand**: al menos una cuenta que entra por el CLI PLG y escala a
  runner headless + governance. *Verify:* misma cuenta, dos tiers, ACV creciente.

---

## 6. Roadmap por fases

> Cada item lleva **por qué** (ligado al moat) y **verify** (criterio de éxito comprobable,
> al estilo goal-driven). Las fases son secuenciales en prioridad, no en calendario rígido.
> La descomposición ejecutable vive en `roadmap/XX/YY.md`; este apartado conserva la
> estrategia y el orden macro.

### Fase 0 — Afilar y dejar de sangrar (semanas)
*Meta: parar la fuga de esfuerzo en commodity y definir contra qué se mide el producto.*

- **0.1 Congelar el plumbing.** Declarar outbox/sync "good enough" en `.agents/decisions.md`;
  prohibir nuevos tipos de job hechos a mano sin decisión explícita.
  *Verify:* PRs de outbox/sync caen a ~0; aparece la nota de freeze.
- **0.2 Métricas de producto.** Hoy no se mide la **calidad del output del agente**. Instrumentar
  por run: % runs que llegan a PR, % PR que pasan verificación, reaperturas, tiempo
  clarify→PR. Reusar el stream de eventos (`/v1/events/stream`).
  *Verify:* dashboard/endpoint con esas 4 métricas sobre datos reales.
- **0.3 Resolver el stub `managed`.** Implementado: `managed` se eliminó del contrato y
  `AgentExecutorType` queda en `remote_worker`.
  *Verify:* no quedan rutas que acepten `managed` sin implementación.
- **0.4 Elegir el ICP beachhead** (recomendado: equipos en sectores regulados que **no
  pueden** mandar código a Devin/Copilot cloud → self-hosted + BYO-agent + memoria interna).
  *Verify:* una frase de ICP en este doc, consensuada.

### Fase 1 — Cerrar el bucle: Verificación + Spec (prioridad 1) ★ el corazón de la idea
*Meta: pasar de "PR abierto" a "PR verificado contra la spec". Es la tesis hecha producto.*

> **Cobertura del verify en las dos formas del runner (gap G1).** El bucle verify se
> diseñó sobre el runner *headless* dueño de git (#28), pero el motion de *land*
> (§0b/§5c) es el **CLI atendido**, donde el dev hace su git y el webhook
> `pull_request opened` mueve a `review` — saltándose el gate. Para que el
> diferenciador aplique al wedge de entrada, el **gate de dominio (1.1) es
> server-side y autoritativo** sobre la transición, no solo un pre-push del runner; y
> el CLI atendido reporta el mismo `verification` vía `agentboard verify`. Ejecutable
> en `roadmap/03/04` y `roadmap/04/04`.

- **1.1 Acción `artifact.verify` (o extender `artifact.validate`).** Implementado en
  `config.ts` + `workflowActionEngine.ts`: ejecutar un comando de verificación (tests/lint/
  script de aceptación) en el runner, parsear pass/fail, y **gate** el avance de estado.
  *Verify:* un run cuyo build falla los tests **no** llega a `review`; queda registrado en
  `workflow_action_runs` con el detalle.
- **1.2 Criterios de aceptación estructurados.** Que `clarify-business`/`clarify-technical`
  emitan `acceptance.json` (criterios verificables), no solo prosa en `refined-spec.md`.
  Consumido por 1.1 y escrito al `context.md` del build.
  *Verify:* el artefacto de spec contiene criterios; el verify los referencia 1:1.
- **1.3 `decision.check` bloqueante (opcional por estado).** Implementado como governance
  opt-in al salir de estado, con `mode: block`, `areas` y eventos de bloqueo/warning.
  *Verify:* una tarea en un área sin ADR aceptado se bloquea si el gate es `block`.
- **1.4 Bucle de reparación.** Implementado: si verify falla, abrir automáticamente un nuevo run de "fix"
  con el output del fallo como contexto (reusar el patrón `onCommentAdded`/`resume_from` de
  `policy.ts`).
  *Verify:* un fallo de verify dispara un run de fix con el log adjunto, sin intervención.

### Fase 2 — Memoria que compone (prioridad 2)
*Meta: el diferenciador "tu proyecto recuerda" — imposible para tools sin estado.*

- **2.1 Embeddings/pgvector** para `searchDocumentation` y `findSimilarTasks`. Implementado
  con fallback lexical/`ILIKE`; pgvector mantiene #8 (Postgres como fuente de verdad).
  *Verify:* búsqueda semántica supera al baseline `ILIKE` en un set de evaluación interno.
- **2.2 Trazabilidad del "por qué".** Cada PR enlaza la evidencia (ADRs/docs/decisiones) que
  lo fundamentó (ya hay `run_context_evidence_snapshots`); exponerlo en el PR.
  *Verify:* el cuerpo del PR cita las fuentes de contexto usadas.
- **2.3 Scoring/dedup de evidencia** y presupuesto de tokens de contexto por perfil.
  *Verify:* contexto por run acotado y ordenado por relevancia, medible.

### Fase 3 — BYO-agent y multi-proveedor con profundidad (prioridad 3)
*Meta: igualar el "no lock-in" de Tembo, pero con workflow+memoria+verify encima.*

- **3.1 Perfiles de agente de referencia** (Claude Code, Codex CLI, Cursor CLI, OpenHands)
  como `agent_profiles` + comandos de runner documentados (`agentProfiles.ts` ya soporta
  `executorKey`/`executorConfig`/`promptTemplate`).
  *Verify:* el mismo workflow corre con ≥2 agentes distintos cambiando solo el perfil.
- **3.2 Routing por capacidad/tipo de tarea** (qué agente para qué estado).
  *Verify:* una tarea "bug" y una "feature" eligen perfiles distintos por config.
- **3.3 Observabilidad por run:** coste/tokens/latencia en `run.output` + eventos.
  *Verify:* dashboard de coste por proyecto/agente.

### Fase 4 — Productizar governance / control plane (prioridad 4)
*Meta: el envoltorio enterprise que convierte "herramienta" en "plataforma".*

- **4.1 Dashboards sobre el event stream** (estado de tareas, runs, dead-letters, métricas F0).
- **4.2 Policy gates** (p. ej. "no auto-merge sin verify verde + aprobación humana").
- **4.3 Multi-repo** en el runner (hoy `config.repo` único).
- **4.4 Profundidad RBAC/audit** para compliance.
  *Verify (global):* un piloto enterprise pasa su checklist de auditoría con estas vistas.

---

## 7. Anti-roadmap — lo que NO hay que construir (para no malgastar esfuerzo)

- ❌ **Más tipos de job de outbox a mano / un motor de cola genérico.** Si se escala, primero una
  job lib **Postgres-native** (graphile-worker/pg-boss/River, respeta #8); Temporal/Inngest solo si
  se supera Postgres del todo (eso revisaría #8). Respetar #8 mientras Postgres aguante.
- ❌ **Constructor visual de workflows** (eso es n8n; el DSL con estado es la fuerza).
- ❌ **Construir un modelo fundacional o un agente de codegen propio** (es el juego de
  Devin/Claude Code; mantente BYO en el codegen). Llamar a un LLM como *herramienta* del
  control plane —embeddings, scoring, juicio— sí está permitido y es útil; lo que no se
  construye es el modelo/agente.
- ❌ **Flota de ejecución gestionada en cloud como prioridad** (capital + incumbentes;
  además mata el moat self-hosted). Tope: ofrecer "control plane gestionado + tus runners".
- ❌ **Carrera por el bucle crudo ticket→PR** (commodity GA; asúmelo, no lo lideres).
- ❌ **Reabrir board-first / contratos board** (ya muerto, #2/#19 — correcto).

---

## 8. Riesgos y la única apuesta

**Riesgos**
1. **La categoría se llena rápido** (Tembo, Coder, Copilot coding agent). La ventana del
   *wedge* BYO+governance se estrecha; hay que diferenciar por workflow/verify/memoria YA.
2. **Tendencia interna a sobre-invertir en plumbing** (visible en el log de decisiones). Es
   el mayor riesgo de ejecución propio; F0.1 existe para contenerlo.
3. **BYO-agent ⇒ la calidad del código la pone el agente del cliente.** Tu valor debe vivir
   en workflow + memoria + verificación + governance, no en el codegen crudo.
4. **Dependencia de un solo ICP**; validar pronto que "regulado/self-hosted" paga.

**La apuesta única (repetida a propósito):**
> AgentBoard gana si es *el plano de control de un SDLC con estado, verificable y anclado
> en memoria, sobre tu propio stack y tus propios agentes* — no "otro bot de ticket→PR".
> Todo lo que no sirva a esa frase es candidato a *freeze* o *kill*.

**Criterio de muerte/pivote (la Regla de cierre aplicada a la estrategia).** Una apuesta
sin condición de falsación es fe, no estrategia. Esta se abandona/replantea si, hacia el
hito **B2** (§5c), se cumple cualquiera de:
- Un competidor del wedge (Tembo/Coder) envía *workflow con estado clarify→spec→verify +
  memoria de proyecto* como 1ª clase antes que tú: el espacio en blanco se cerró.
- Ningún piloto del ICP regulado paga por self-hosted/governance (B2 falla): la
  willingness-to-pay no estaba donde se supuso → reconsiderar ICP, no solo el producto.
- El verify estructurado no mueve ninguna métrica de calidad (§0.2) sobre datos reales:
  el "PR verificado" no vale más que el "PR abierto" para el usuario.
Si ninguna se cumple a B2, la apuesta sigue viva; el riesgo es *no* tener gatillo y seguir
invirtiendo por inercia (riesgo #2).

---

## 9. Decisiones abiertas y ratificadas

La épica 00 ya ratificó las decisiones de producto/arquitectura en `.agents/decisions.md`.
No deben seguir tratándose como abiertas:

| Decisión ratificada | Fuente |
|---|---|
| Self-hosted/BYO por defecto; ejecución gestionada cloud fuera de contrato MVP | `.agents/decisions.md` #31, #41 |
| Freeze de plumbing commodity; job-lib Postgres-native solo al escalar | `.agents/decisions.md` #31, #35 |
| ICP beachhead regulado/self-hosted/BYO-agent | `.agents/decisions.md` #31 |
| Métrica/adopción como proyección project-scoped del event log | `.agents/decisions.md` #34 |
| Dashboard/control-plane como agregado application-layer | `.agents/decisions.md` #43 |

La única decisión editorial pendiente es el idioma de documentación estratégica; por coherencia
con `.agents/*`, este documento se mantiene en ES.

---

## Fuentes (verificación competitiva, jun-2026)

- n8n AI agents & límites de estado: [n8n.io/ai-agents](https://n8n.io/ai-agents/),
  [Latenode review](https://latenode.com/blog/low-code-no-code-platforms/n8n-setup-workflows-self-hosting-templates/n8n-ai-agents-2025-complete-capabilities-review-implementation-reality-check)
- GitHub Copilot coding agent (GA): [github.blog](https://github.blog/news-insights/product-news/github-copilot-meet-the-new-coding-agent/),
  [docs](https://docs.github.com/en/copilot/concepts/agents/cloud-agent/about-cloud-agent)
- Devin / Cursor / Jules (ticket→PR): [techsy.io](https://techsy.io/en/blog/background-coding-agents-compared),
  [builder.io](https://www.builder.io/blog/best-ai-background-agents-for-developers-2026)
- Orquestación / control plane / Tembo / Coder: [tembo.io](https://www.tembo.io/blog/top-coding-agent-tools),
  [InfoQ — Coder self-hosted](https://www.infoq.com/news/2026/05/coder-agents-self-hosted-ai/),
  [augmentcode orchestrators](https://www.augmentcode.com/tools/open-source-agent-orchestrators)
- Clarificación de specs antes de codear: [Kinde](https://www.kinde.com/learn/ai-for-software-engineering/workflows/from-jira-ticket-to-production-code-ai-powered-spec-workflows/),
  [Augment — Jira→PR](https://www.augmentcode.com/guides/jira-ticket-to-pull-request-automation)
