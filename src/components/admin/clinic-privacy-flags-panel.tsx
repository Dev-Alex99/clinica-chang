"use client";

import { useId } from "react";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Panel } from "@/components/ui/panel";

export interface ClinicPrivacyFlagsPanelProps {
  readonly tvShowFullNamesEnabled: boolean;
  readonly onTvShowFullNamesChange: (enabled: boolean) => void;
  readonly voiceDictationEnabled: boolean;
  readonly onVoiceDictationChange: (enabled: boolean) => void;
}

/**
 * Per-clinic LGPD opt-in flags edited in Administração › Clínica (docs/legal ticket 10).
 * Both stay off by default and show explicit LGPD risk notices before and when enabled.
 */
export function ClinicPrivacyFlagsPanel({
  tvShowFullNamesEnabled,
  onTvShowFullNamesChange,
  voiceDictationEnabled,
  onVoiceDictationChange,
}: ClinicPrivacyFlagsPanelProps) {
  const idPrefix = useId();
  const tvHintId = `${idPrefix}-tv-full-names-hint`;
  const dictationHintId = `${idPrefix}-voice-dictation-hint`;

  return (
    <Panel title="Privacidade e recursos opcionais (LGPD)">
      <div className="flex flex-col gap-5">
        <p className="text-sm text-neutral-600">
          Por padrão, estes recursos ficam desativados para reduzir a exposição de dados pessoais
          dos pacientes. Cada alteração fica registrada na auditoria da clínica.
        </p>

        <div className="flex flex-col gap-2">
          <label className="flex items-start gap-3 text-sm font-medium text-neutral-900">
            <input
              type="checkbox"
              checked={tvShowFullNamesEnabled}
              onChange={(event) => onTvShowFullNamesChange(event.target.checked)}
              aria-describedby={tvHintId}
              className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600"
            />
            Exibir nome completo na TV da recepção
          </label>
          <p id={tvHintId} className="pl-7 text-sm text-neutral-600">
            Por padrão, o painel da sala de espera mostra apenas o primeiro nome e a inicial do
            sobrenome (ex.: «Maria C.»), opção recomendada pela LGPD. Ativar esta opção expõe o nome
            completo dos pacientes na tela pública da recepção.
          </p>
          {tvShowFullNamesEnabled ? (
            <div className="pl-7">
              <InlineAlert tone="warning" title="Risco de exposição na sala de espera (LGPD)">
                O nome completo dos pacientes ficará visível a todas as pessoas na recepção.
                Mantenha desativado se a clínica preferir reduzir a exposição de dados pessoais.
              </InlineAlert>
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <label className="flex items-start gap-3 text-sm font-medium text-neutral-900">
            <input
              type="checkbox"
              checked={voiceDictationEnabled}
              onChange={(event) => onVoiceDictationChange(event.target.checked)}
              aria-describedby={dictationHintId}
              className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600"
            />
            Habilitar ditado por voz no atendimento
          </label>
          <p id={dictationHintId} className="pl-7 text-sm text-neutral-600">
            Usa o mecanismo de reconhecimento de voz do navegador nos campos clínicos. O áudio
            ditado pode ser enviado e processado pelo fornecedor do navegador (como o Google no
            Chrome); mantenha desativado, salvo se a clínica aceitar este risco.
          </p>
          {voiceDictationEnabled ? (
            <div className="pl-7">
              <InlineAlert tone="warning" title="Processamento de áudio pelo navegador (LGPD)">
                O áudio ditado nos atendimentos pode ser processado pelo fornecedor do navegador.
                Ative apenas se a clínica, como controladora dos dados, aceitar este risco e
                informar os titulares.
              </InlineAlert>
            </div>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}
