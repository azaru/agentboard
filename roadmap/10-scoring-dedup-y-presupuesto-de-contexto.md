# 10 — Scoring, dedup y presupuesto de contexto

- **Fase:** 2
- **Prioridad:** P3
- **Estado:** done
- **Baby steps:** [`10/`](./10/)

## Intencion

Entregar menos contexto y mejor contexto: ranking global, dedup y presupuesto por
perfil, con rastro de lo descartado.

## Arquitectura protegida

- Recorte antes del snapshot.
- Presupuesto en perfil, no global.
- Nada se descarta silenciosamente.

## Verify de la epica

- Orden determinista por relevancia: `selectContextEvidence` normaliza score 0..1 y ordena
  por score, kind, source, title e identidad.
- Duplicados colapsados: dedup por `kind:id`, URL o hash normalizado de contenido.
- Snapshot coincide con `context.md`: `getRunWorkItem` aplica seleccion antes de
  `createRunContextEvidenceSnapshot`; el runner renderiza `workItem.contextEvidence` desde
  esa misma lista.

## Estado

done
