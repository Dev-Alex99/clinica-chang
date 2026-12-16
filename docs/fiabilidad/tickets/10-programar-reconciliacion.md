# 10 — Programar la reconciliación de objetos huérfanos

**Riesgo:** bajo · **Origen:** hallazgo 25 · **Tamaño:** 1–2 horas (despliegue)

## Problema
Una emisión que falla después de escribir el PDF deja un objeto que ninguna fila referencia. `pnpm documents:reconcile-orphans` los borra, pero solo se ejecuta a mano.

## Criterios de aceptación
- El servicio `backup`, o un *cron* del contenedor, ejecuta la reconciliación una vez al día en modo informe, y borra solo con una bandera explícita.
- `docs/09-despliegue-coolify-hostinger.md` lo describe.
