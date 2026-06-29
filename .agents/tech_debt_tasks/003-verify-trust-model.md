# 003 - Modelo de confianza del verify (cerrar G2/C2)  [P1]

Estado: resuelta.

Evidencia:
- Decision #44 documenta baseline `self_reported` y modo enterprise `attested`.
- `RunVerificationResult` admite `trust` y `attestation`.
- Runner headless y CLI atendido firman verify con HMAC-SHA256 si
  `verificationAttestation` esta configurado.
- Server valida firmas contra `AGENTBOARD_VERIFY_ATTESTATION_KEYS`; solo entonces
  marca `trust='attested'`.
- Eventos `workflow.verify_passed/failed` guardan `trust`, `principal` y
  `attestation`.
- `policy_gates.verify_trust: attested` hace que `require_green_verify` ignore
  verify self-reported.
- Tests ejecutados: `npx tsc -p tsconfig.json --noEmit`,
  `npx vitest run packages/server/src/http/verificationAttestation.test.ts packages/runner/src/config.test.ts packages/runner/src/run.test.ts packages/core/src/policyGates.test.ts packages/core/src/config.test.ts packages/core/src/taskVerification.test.ts packages/cli/src/commands/verify.test.ts`.

## Problema

El verify es un booleano auto-reportado por el runner del cliente, sin atestacion.
`packages/core/src/application/taskVerification.ts:31` toma
`input.verification.passed` (de `finishRun`) y emite `workflow.verify_passed` tal
cual. No hay firma, atestacion ni re-ejecucion. Los gates de dominio (epicas 04/14)
y la policy `require_green_verify` (#37) confian en ese booleano.

Para el ICP que sostiene TODO el wedge (regulado, self-hosted, que necesita
governance auditable), un verify self-reported por la maquina del cliente no es
governance auditable. Es el gap G2 de `roadmap/README.md`.

## Objetivo

Definir y documentar la POSTURA de confianza del verify, y dar al menos un modo que
sea auditable para el ICP regulado, sin mover git auth ni ejecucion al server (#28).

## Tension de diseño

El runner es del cliente por diseño (#28: ejecucion en el data plane del cliente).
"Confiable por ser misma org" puede bastar para el tier Team; el tier Enterprise
regulado puede exigir mas. La decision es de PRODUCTO, no solo tecnica, y debe
quedar como decision nueva en `.agents/decisions.md`.

## Opciones (a decidir explicitamente, no todas)

1. **Runner confiable por identidad (baseline).** El `verification` se acepta porque
   el runner se autentica con un service account de la misma org; el evento de audit
   registra que es self-reported y por que worker/principal. Documentar el limite.
2. **Atestacion firmada.** El runner firma el `RunVerificationResult` (incl. comando,
   exit code, hash del worktree/HEAD) con una clave del cliente; el server verifica
   la firma y la guarda en el evento. Hace el verify no repudiable.
3. **Re-ejecucion server-side (no para el ICP self-hosted).** Solo viable donde el
   control plane puede ejecutar; para el ICP regulado NO aplica (rompe residencia).

## Arquitectura propuesta (MVP)

1. Marcar explicitamente cada evento `workflow.verify_*` con su nivel de confianza:
   `payload.trust = 'self_reported' | 'attested'` y el principal/worker.
2. Para el tier que lo exija, exigir atestacion firmada (opcion 2) antes de que la
   policy `require_green_verify` cuente el verify como evidencia valida.
3. El audit export (#39) y el dashboard (#43) exponen el nivel de confianza del
   verify, para que un auditor distinga "el cliente dijo que paso" de "verify
   atestado".

## Cambios de codigo

- `core/src/application/taskVerification.ts`: registrar `trust` y principal.
- `api-client`: `RunVerificationResult` admite firma/atestacion opcional.
- `runner`: firmar el resultado cuando hay clave configurada (opcion 2).
- `policyGates.ts`: la policy puede exigir `trust = 'attested'`.
- `projectAudit.ts`: proyectar el nivel de confianza.

## Invariantes

- No se mueve git auth ni ejecucion del agente al server (#28).
- Postgres sigue siendo fuente de verdad; sin servicios nuevos de cola.
- La residencia de datos del ICP regulado se preserva.

## Definicion de hecho

- Una decision nueva en `.agents/decisions.md` fija la postura de confianza.
- Los eventos `workflow.verify_*` declaran `trust` y principal.
- Una policy enterprise puede exigir verify atestado, no solo self-reported.
