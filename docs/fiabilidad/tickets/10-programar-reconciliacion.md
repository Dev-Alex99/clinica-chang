# 10 — Programar la reconciliación de objetos huérfanos

**Riesgo:** bajo · **Origen:** hallazgo 25 · **Tamaño:** 1–2 horas (despliegue)

**Estado:** hecho el 2026-12-28.

## Problema
Una emisión que falla después de escribir el PDF deja un objeto que ninguna fila referencia. `pnpm documents:reconcile-orphans` los borra, pero solo se ejecuta a mano.

## Criterios de aceptación
- El servicio `backup`, o un *cron* del contenedor, ejecuta la reconciliación una vez al día en modo informe, y borra solo con una bandera explícita.
- `docs/09-despliegue-coolify-hostinger.md` lo describe.

## Solución
- `docker/backup.Dockerfile` compila en una etapa `node:22-alpine` el binario autocontenido `/usr/local/lib/documents-maintenance.cjs` con `esbuild` e instala `nodejs` en la imagen `postgres:16-alpine` del servicio `backup`.
- `docker/backup.sh` ejecuta `run_reconcile` una vez al día justo después de que termine el respaldo diario (garantizando un respaldo recién creado antes de cualquier borrado). Por defecto (`RECONCILE_ORPHANS_APPLY=false`) corre en modo informe (`reconcile-orphans --all-clinics` sin `--apply`); solo añade `--apply` cuando `RECONCILE_ORPHANS_APPLY=true` exactamente. También admite `--reconcile-only` para ejecuciones manuales bajo demanda y registra errores sin alterar `status.json`.
- `docker-compose.coolify.yml` pasa al servicio `backup` `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `DOCUMENT_STORAGE_DIR`, `ATTACHMENT_STORAGE_DIR` y `RECONCILE_ORPHANS_APPLY` (por defecto `false`), y monta los volúmenes de documentos y adjuntos con permiso de escritura para que `--apply` pueda eliminar huérfanos cuando se active.
- `docs/09-despliegue-coolify-hostinger.md` documenta la variable `RECONCILE_ORPHANS_APPLY`, la ejecución diaria en el servicio `backup`, la cobertura de adjuntos y la ejecución bajo demanda.
- Tests: `scripts/coolify-compose.test.ts` verifica el Dockerfile, el compose, la sintaxis de `docker/backup.sh` (`sh -n`) y que `--apply` solo se pasa cuando `RECONCILE_ORPHANS_APPLY=true`.
