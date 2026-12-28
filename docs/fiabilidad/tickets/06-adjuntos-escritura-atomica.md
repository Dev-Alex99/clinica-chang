# 06 — Adjuntos: escritura atómica y limpieza con el disco lleno

**Riesgo:** medio · **Origen:** hallazgo 13 · **Tamaño:** medio día

**Estado:** hecho el 2026-12-28.

## Problema
`putObject` de los adjuntos (`src/lib/attachments/attachment-service.ts:88-92`) escribe directamente en la clave final. Con `ENOSPC`, o si el proceso muere a mitad, queda un archivo parcial que ninguna fila referencia y que el reconciliador no recorre: solo recorre documentos. El usuario ve "Erro interno". En el almacén de documentos (`src/lib/storage/local-object-store.ts:69-74`), si falla `writeFile` o `sync`, el `.partial` tampoco se borra en el momento.

## Propuesta
- Los adjuntos usan `LocalFilesystemObjectStore.putImmutable`, que escribe en un temporal y lo publica con `link`, con `unlink` del temporal si falla.
- `ENOSPC` responde 507 con el mensaje "Sem espaço de armazenamento no servidor. Avise a administração." y se registra como error.
- El reconciliador también recorre los adjuntos.
- `/api/health` informa del espacio libre del volumen de datos.

## Criterios de aceptación
- Test con un almacén que falla a mitad de la escritura: no queda ningún archivo y la respuesta es el 507 en pt-BR.

## Solución
- `LocalFilesystemObjectStore.putImmutable` (`src/lib/storage/local-object-store.ts`) cierra el descriptor sin ocultar el error original y ejecuta `unlink` del archivo temporal `.partial` de inmediato si fallan `writeFile`, `sync`, `close` o `link`.
- `LocalFilesystemAttachmentStorage` (`src/lib/attachments/attachment-service.ts`) delega `putObject` en `LocalFilesystemObjectStore.putImmutable` y `getObject` en `LocalFilesystemObjectStore.get`; `addReportImages` (`src/lib/clinical/report-images/report-images-service.ts`) incluye el bucle de escritura en el `try/catch` para limpiar imágenes previas si falla una posterior del lote.
- `apiHandler` (`src/lib/http/api-handler.ts`) mapea `ENOSPC` (directo o en `cause`) y el SQLSTATE `53100` de PostgreSQL a HTTP `507` (`INSUFFICIENT_STORAGE`) con `"Sem espaço de armazenamento no servidor. Avise a administração."` y registra un `logger.error` sin PII ni rutas.
- `reconcileOrphanAttachmentObjects` (`src/lib/documents/reconcile-document-objects.ts`) y `createAttachmentObjectStoreJanitor` (`src/lib/storage/attachment-object-store.ts`) amplían `documents:reconcile-orphans` (`src/cli/documents-maintenance.ts`) para recorrer también los adjuntos (incluidos `*.partial` y claves heredadas de la clínica nº 1), con auditoría `ATTACHMENT_ORPHAN_OBJECT_DELETED`.
- `readStorageDiskSpace` (`src/lib/storage/disk-space.ts`) consulta `statfs` sobre el volumen de datos (`ATTACHMENT_STORAGE_DIR`, subiendo al directorio padre existente si aún no se creó) y `GET /api/health` expone `storage: { status, freeBytes, totalBytes }` sin revelar rutas ni alterar el código HTTP del *healthcheck*.
- Tests: `local-object-store.test.ts` (limpieza de `.partial` tras `ENOSPC` en `writeFile` y `sync`), `attachment-service.test.ts` (escritura atómica de solo lectura + almacén que falla a mitad de escritura con `ENOSPC`, sin archivo ni fila residual y respuesta 507 en pt-BR), `api-handler.test.ts` (`ENOSPC` / `53100` → 507), `reconcile-attachment-objects.test.ts`, `documents-maintenance.test.ts`, `disk-space.test.ts` y `src/app/api/health/route.test.ts`.
