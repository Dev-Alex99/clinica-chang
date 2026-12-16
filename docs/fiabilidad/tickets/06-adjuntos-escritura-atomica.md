# 06 — Adjuntos: escritura atómica y limpieza con el disco lleno

**Riesgo:** medio · **Origen:** hallazgo 13 · **Tamaño:** medio día

## Problema
`putObject` de los adjuntos (`src/lib/attachments/attachment-service.ts:88-92`) escribe directamente en la clave final. Con `ENOSPC`, o si el proceso muere a mitad, queda un archivo parcial que ninguna fila referencia y que el reconciliador no recorre: solo recorre documentos. El usuario ve "Erro interno". En el almacén de documentos (`src/lib/storage/local-object-store.ts:69-74`), si falla `writeFile` o `sync`, el `.partial` tampoco se borra en el momento.

## Propuesta
- Los adjuntos usan `LocalFilesystemObjectStore.putImmutable`, que escribe en un temporal y lo publica con `link`, con `unlink` del temporal si falla.
- `ENOSPC` responde 507 con el mensaje "Sem espaço de armazenamento no servidor. Avise a administração." y se registra como error.
- El reconciliador también recorre los adjuntos.
- `/api/health` informa del espacio libre del volumen de datos.

## Criterios de aceptación
- Test con un almacén que falla a mitad de la escritura: no queda ningún archivo y la respuesta es el 507 en pt-BR.
