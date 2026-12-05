export function ConnectionNotice() {
  return (
    <div
      role="status"
      className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-950"
    >
      Conexão em tempo real instável. A fila continua sendo atualizada a cada 30 segundos; tentando
      reconectar...
    </div>
  );
}
