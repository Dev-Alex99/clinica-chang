# Plano de Resposta a Incidentes de Segurança e Runbook Operacional — CuraDesk

> **MINUTA PARA REVISÃO JURÍDICA — NÃO É ACONSELHAMENTO JURÍDICO.**
> Rascunho técnico-jurídico redigido a partir da arquitetura e dos controles efetivamente implantados no CuraDesk em 28/12/2026 (código e documentação do repositório). Deve ser revisado e aprovado por advogado(a) inscrito(a) na OAB com atuação em proteção de dados e direito sanitário antes da adoção definitiva. Os trechos entre colchetes (`[...]`) indicam dados, contatos ou decisões pendentes de definição.

**Versão:** [0.1 — minuta] · **Vigência a partir de:** [DATA] · **Revisão prevista:** [SEMESTRAL / ANUAL]

---

## 1. Objetivo, escopo e divisão de responsabilidades

1.1. Este documento estabelece o procedimento do **CuraDesk** (**[RAZÃO SOCIAL DO CURADESK]**, CNPJ **[CNPJ DO CURADESK]**) para **detectar, conter, investigar, remediar, documentar e comunicar** incidentes de segurança envolvendo dados pessoais e dados pessoais sensíveis tratados na Plataforma, em conformidade com o art. 48 da Lei nº 13.709/2018 (**LGPD**), a **Resolução CD/ANPD nº 15/2024** e a cláusula 7 do [Contrato de Operador (DPA)](./contrato-de-operador-dpa.md).

1.2. **Conceito de incidente de segurança:** qualquer evento adverso confirmado, relacionado à violação das propriedades de **confidencialidade, integridade, disponibilidade ou autenticidade** da segurança de dados pessoais (acesso não autorizado, vazamento, destruição, perda, alteração indevida, indisponibilidade prolongada ou comprometimento de credenciais/chaves). Eventos meramente suspeitos devem ser triados imediatamente como incidentes potenciais até descarte documentado.

1.3. **Divisão de papéis:**

| Papel | Responsabilidades principais |
| :-- | :-- |
| **CuraDesk (Operador)** | Monitorar sinais técnicos; conter o incidente na infraestrutura e na aplicação; preservar evidências sem alterar a trilha de auditoria; notificar a Clínica afetada em até **[24 horas]** da ciência (DPA, cláusula 7.1); fornecer suporte técnico para a comunicação à ANPD e aos titulares; manter registro interno por no mínimo **5 anos**. **Não** comunica titulares ou a ANPD em nome da Clínica sem autorização expressa desta, salvo obrigação legal. |
| **Clínica (Controladora)** | Avaliar se o incidente pode acarretar risco ou dano relevante aos titulares; decidir e enviar a comunicação à **ANPD** e aos **titulares** nos prazos da Resolução CD/ANPD nº 15/2024; conduzir ações administrativas internas (revogação de acessos locais, orientação a pacientes e equipe); manter seu próprio registro de incidentes por no mínimo **5 anos**. |

### Contatos da equipe de resposta

| Função | Nome | Contatos (24/7 ou plantão) |
| :-- | :-- | :-- |
| **Responsável Técnico / Operador de Infraestrutura** | [NOME] | [E-MAIL] · [TELEFONE/WHATSAPP] |
| **Encarregado pelo Tratamento de Dados (DPO) — CuraDesk** | [NOME] | [E-MAIL — ex.: privacidade@curadesk.com.br] · [TELEFONE] |
| **Assessoria Jurídica Externa (OAB)** | [NOME / ESCRITÓRIO] | [E-MAIL] · [TELEFONE] |
| **Encarregado da Clínica afetada** | Consultar `clinics.dpo_name` / DPA assinado | `clinics.dpo_email` / `clinics.dpo_phone` + canal emergencial do DPA |

---

## 2. Fontes de detecção (implantadas no ambiente atual)

Um incidente pode chegar ao conhecimento do CuraDesk por qualquer uma das seguintes fontes reais da arquitetura implantada (Hostinger VPS KVM 1 + Coolify + Docker Compose):

1. **Endpoint de saúde da aplicação (`GET /api/health`):**
   - `database.rlsEnforced: false` (resposta HTTP `503`): indica que a aplicação conectou com um papel de banco que ignora Row-Level Security (risco imediato de quebra de isolamento entre clínicas).
   - `psychologyEncryption.ok: false` (resposta HTTP `503`): falha de validação da chave `PSYCHOLOGY_ENCRYPTION_KEY`.
   - `backup.status`: `stale` (> 26 horas sem cópia válida), `failed` (última execução falhou) ou `unknown` (ausência ou corrupção de `status.json`).
   - `storage.status`: alerta de esgotamento de espaço em disco do volume de dados.
2. **Console de auditoria e painel administrativo da Clínica:**
   - **`Administração › Registro de Atividades` (`/admin/auditoria`):** tentativas repetidas de login (`LOGIN_FAILED`), acessos negados (`ACCESS_DENIED`), falhas em links compartilhados (`DOCUMENT_SHARE_FAILED`), falhas de identificação em TCLE (`CONSENT_TERM_SIGN_FAILED`), falha de integridade de PDF (`DOCUMENT_PDF_INTEGRITY_FAILED`), exportações incomuns (`PATIENT_RECORD_EXPORTED`) ou acessos fora do atendimento (`chart_access_grants`).
   - **`Administração › Visão geral` (`/admin`):** banner de alerta sobre atraso, falha ou ausência de réplica externa das cópias de segurança.
3. **Logs dos containers Docker (Coolify):**
   - Container `app`: logs estruturados sem PII/PHI (`no-console`), erros críticos de guarda de RLS, erros criptográficos (`PsychologyCryptoError`) ou falhas de integridade SHA-256 em downloads de PDF.
   - Container `backup`: falhas `[backup] FAILED` (local ou réplica `rclone` + GPG para Cloudflare R2) ou `[reconcile] FAILED`.
   - Container `db` (PostgreSQL 16): falhas de autenticação, erros de trigger de imutabilidade ou corrupção de disco.
4. **Logs do servidor VPS Hostinger (`srv1936221.hstgr.cloud`):**
   - Autenticação SSH (`/var/log/auth.log`), bloqueios de força bruta (`fail2ban` — **[CONFIRMAR SE ESTÁ ATIVO NO VPS]**), logs do firewall UFW e logs de acesso/erros do proxy reverso **Traefik** (Coolify).
5. **Relatos humanos:**
   - Notificações enviadas por administradores, médicos, psicólogos, secretárias, pacientes ou terceiros para o canal de segurança/privacidade (`PLATFORM_PRIVACY_EMAIL` / **[E-MAIL DE SEGURANÇA DO CURADESK]**) — por exemplo, perda de celular com aplicativo TOTP, envio de link público para o WhatsApp errado, suspeita de sessão indevida ou computador roubado.

---

## 3. Classificação de severidade e critério ANPD

Classifique o incidente imediatamente na triagem inicial (reavaliando sempre que novas evidências surgirem):

| Nível | Descrição | Exemplos típicos no CuraDesk | Ação imediata |
| :-- | :-- | :-- | :-- |
| **S1 — Crítico** | Comprometimento confirmado ou altamente provável de confidencialidade/integridade de dados sensíveis em escala, quebra de isolamento multiclínica, exposição de psicologia ou invasão de servidor/chaves | `rlsEnforced=false` em produção; acesso não autorizado ao VPS/Coolify/PostgreSQL; vazamento de `PSYCHOLOGY_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY` ou `BACKUP_PASSPHRASE`; exfiltração de banco ou backups; ransomware; acesso indevido a `psychology_records` | Contenção imediata (< 1 h); acionamento do Encarregado e da Assessoria Jurídica; notificação preliminar à(s) Clínica(s) em até **24 h** (meta interna: **4 h**) |
| **S2 — Alto** | Comprometimento restrito a uma conta privilegiada ou clínica específica, ou alteração/perda de integridade de documentos clínicos | Conta de `ADMIN`, `DOCTOR` ou `PSYCHOLOGIST` comprometida; `DOCUMENT_PDF_INTEGRITY_FAILED` confirmado; envio de link de documento/prontuário a terceiro que chegou a baixar o arquivo; furto de equipamento com sessão aberta sem logout | Contenção imediata (< 2 h); revogação de sessões/conta; notificação à Clínica em até **24 h** (meta interna: **8 h**) |
| **S3 — Médio** | Exposição limitada sem confirmação de acesso por terceiro, indisponibilidade relevante ou falha persistente de backup | Link público enviado para contato errado e revogado antes de acesso (confirmado em `document_share_links.access_count = 0`); falha de backup por > 48 h sem perda de dados; conta `SECRETARY` bloqueada por força bruta sem acesso bem-sucedido | Contenção em até 4 h; notificação à Clínica em até **24 h**; correção e registro interno |
| **S4 — Baixo / Evento de segurança** | Tentativa bloqueada pelos controles sem impacto em dados pessoais | Varreduras de porta/SSH bloqueadas pelo UFW; tentativas de login bloqueadas por rate limit; tentativas falhas de CPF em `/documento` bloqueadas na 5ª tentativa | Registro operacional e monitoramento; avaliar se entra no registro interno de incidentes conforme impacto |

### Critério de risco ou dano relevante (Resolução CD/ANPD nº 15/2024, art. 5º)

Pela Resolução CD/ANPD nº 15/2024, a comunicação à ANPD e aos titulares pela Clínica Controladora é obrigatória quando o incidente puder acarretar **risco ou dano relevante**, o que ocorre quando **afeta significativamente interesses e direitos fundamentais** dos titulares **e** envolve ao menos um dos seguintes critérios (entre outros):

- **dados pessoais sensíveis** (prontuário médico, diagnósticos CID-10/CIAP-2, alergias, exames, laudos, TCLEs);
- **dados de crianças, adolescentes ou idosos**;
- **dados protegidos por sigilo legal, judicial ou profissional** (sigilo médico e **sigilo psicológico** — Resolução CFP nº 01/2009);
- **dados de autenticação em sistemas** (credenciais, tokens de sessão, segredos MFA);
- **dados financeiros** (`payments`).

> **Regra prática para a saúde:** quase todo incidente de confidencialidade confirmado envolvendo prontuários médicos ou registros de psicologia atende aos critérios de risco ou dano relevante e exige comunicação à ANPD e aos titulares pela Controladora. Em caso de dúvida, acionar a Assessoria Jurídica antes de descartar a comunicação.

---

## 4. Runbook operacional — Passo a passo para o Operador (CuraDesk)

### Fase 1 — Triagem e preservação de evidências (ANTES de qualquer reinício)

1. **Abrir registro do incidente** com identificador único (`INC-AAAA-NNN`), data/hora UTC e `America/Bahia` da detecção e da ciência, e pessoa responsável pela condução.
2. **NUNCA alterar, apagar ou executar `TRUNCATE` em `audit_logs`** (além de ser proibido por trigger de banco e `REVOKE UPDATE, DELETE`, é prova forense e regulatória).
3. **Coletar snapshot forense somente-leitura** em diretório isolado no servidor ou máquina segura do operador (fora de `/app/storage` e fora de rotas públicas), gerando hash SHA-256 de cada artefato coletado:

```bash
# 1. Estado atual do endpoint de saúde
curl -sS https://app.curadesk.com.br/api/health > /root/incidente-INC-AAAA-NNN-health.json

# 2. Logs dos containers (ajustar janela temporal --since conforme o incidente)
docker logs --since 48h <contenedor-app> > /root/incidente-INC-AAAA-NNN-app.log 2>&1
docker logs --since 48h <contenedor-db> > /root/incidente-INC-AAAA-NNN-db.log 2>&1
docker logs --since 48h <contenedor-backup> > /root/incidente-INC-AAAA-NNN-backup.log 2>&1

# 3. Logs de autenticação do host VPS (se houver suspeita de invasão do servidor)
sudo cp /var/log/auth.log /root/incidente-INC-AAAA-NNN-auth.log

# 4. Exportação somente-leitura da janela relevante de audit_logs e sessões
docker exec <contenedor-db> sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\copy (SELECT * FROM audit_logs WHERE created_at >= NOW() - INTERVAL '\''7 days'\'' ORDER BY created_at) TO STDOUT WITH CSV HEADER"' \
  > /root/incidente-INC-AAAA-NNN-audit.csv

# 5. Gerar hashes de integridade das evidências
sha256sum /root/incidente-INC-AAAA-NNN-* > /root/incidente-INC-AAAA-NNN.sha256
```

### Fase 2 — Contenção técnica (conforme o vetor do incidente)

Execute apenas as ações necessárias ao vetor identificado, registrando horário e autor de cada comando:

#### A. Conta de usuário comprometida ou dispositivo perdido

- **Se a conta pertence a uma única clínica:** orientar a `ADMIN` da clínica a desativar o usuário em `/admin/equipe` (a desativação revoga sessões e o trigger em `users` remove automaticamente todos os `user_remembered_devices`) ou redefinir senha e MFA.
- **Se a conta é compartilhada entre clínicas, ou a `ADMIN` não está acessível / foi comprometida:** usar a CLI de operador `/app/docker/clinic-admin.cjs` no container `app`:

```bash
# Redefinir senha (emite senha temporária única, revoga todas as sessões e limpa dispositivos lembrados)
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs update-account \
  --email usuario@clinica.com.br --reset-password

# Redefinir MFA (apaga segredo TOTP e códigos de recuperação, revoga todas as sessões e dispositivos lembrados)
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs reset-mfa \
  --email usuario@clinica.com.br
```

- **Revogação emergencial de sessões em massa (se necessário em S1, preservando as linhas para auditoria):**

```bash
# Revoga todas as sessões ativas de um usuário específico (ou remova o WHERE user_id para revogar globalmente)
docker exec <contenedor-db> sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "UPDATE sessions SET revoked_at = NOW() WHERE user_id = '\''<USER_UUID>'\'' AND revoked_at IS NULL;"'
```

- **Rascunhos locais no navegador (IndexedDB):** se o computador de um médico foi comprometido/furtado, orientar a clínica de que rascunhos médicos não salvos ficam cifrados em IndexedDB por até **24 horas** (psicologia **nunca** grava rascunhos locais). O logout imediato (`Sair`) apaga todas as cópias e chaves; em caso de furto de equipamento sem logout, avaliar o risco de exposição de rascunhos pendentes na última janela de 24 horas.

#### B. Isolamento imediato de uma clínica afetada

Quando houver comprometimento amplo dentro de uma clínica específica ou instrução formal da Controladora para paralisar acessos:

```bash
# Suspende a clínica sem apagar nenhum dado:
# - sessões perdem acesso (API retorna 409)
# - links públicos (/cadastro, /termo, /documento) e aviso /privacidade/[slug] retornam 404
# - painéis de TV param de exibir chamadas
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs suspend --clinic <slug-ou-uuid>

# Após contenção e autorização da clínica, reverter com:
docker exec <contenedor-app> node /app/docker/clinic-admin.cjs reactivate --clinic <slug-ou-uuid>
```

#### C. Link público ou painel de TV exposto indevidamente

- **Link de documento (`/documento`):** revogar imediatamente o link (ou o documento, se emitido incorretamente) pela interface clínica, ou marcar `document_share_links.revoked_at = NOW()` para o registro específico, verificando `access_count` e `audit_logs` (`DOCUMENT_SHARE_DOWNLOADED`) para saber se houve download.
- **Link de TCLE (`/termo`) ou pré-cadastro (`/cadastro`):** conferir se já foi assinado/concluído (`status`, `used_at`, `signer_ip`, `audit_logs`). Links têm validade curta (24 h padrão).
- **Painel de TV (`/painel`):** revogar o dispositivo em Configurações / painel da clínica (`tv_display_devices.revoked_at`).

#### D. Falha de isolamento (`rlsEnforced: false`) ou comprometimento do servidor/chaves (S1)

1. **Interromper exposição imediatamente:** se `database.rlsEnforced` estiver `false` (o servidor já recusa o arranque e responde `503` em `/api/health`) ou houver invasão ativa do VPS, parar o container `app` ou bloquear tráfego de entrada no proxy/UFW até restaurar o isolamento.
2. **Rotação de `PSYCHOLOGY_ENCRYPTION_KEY` (com suporte nativo a chaves anteriores):**
   - Gerar nova chave de 32 bytes: `openssl rand -hex 32`.
   - No Coolify, atualizar:
     - `PSYCHOLOGY_ENCRYPTION_KEY=<NOVA_CHAVE>`
     - `PSYCHOLOGY_ENCRYPTION_KEY_ID=env-v2` (incrementar identificador)
     - `PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS=env-v1:<CHAVE_ANTIGA>` (permite ler registros antigos enquanto novos registros usam a chave nova; ver `src/lib/psychology/crypto.ts`).
   - Redeploy do serviço `app` e verificar `psychologyEncryption.ok: true` em `/api/health`.
   - **Limitação técnica importante (transparência):** o repositório ainda **não** possui CLI automatizada para recifrar em lote (*re-encrypt*) os registros históricos de `psychology_records` e `psychology_record_addendums` com a nova chave. Se a chave antiga tiver sido exfiltrada junto com uma cópia do banco de dados, os registros cifrados com a chave antiga devem ser considerados expostos e um procedimento dedicado de recifrado deverá ser executado sob supervisão técnica e jurídica.
3. **Rotação de `MFA_ENCRYPTION_KEY`:**
   - **Limitação técnica documentada (`docs/09`):** `MFA_ENCRYPTION_KEY` ainda **não** suporta chaves anteriores simultâneas. Se precisar ser rotacionada por suspeita de comprometimento, será necessário gerar nova chave no Coolify, limpar `mfa_enabled = false`, `mfa_secret_enc = NULL`, `mfa_last_used_step = NULL` em `users` e apagar `user_mfa_recovery_codes`, revogar todas as sessões e obrigar todos os usuários com MFA obrigatório (`ADMIN`, `DOCTOR`, `PSYCHOLOGIST`) a reconfigurar o autenticador no próximo login.
4. **Rotação de credenciais de banco, backups e infraestrutura:**
   - Rotacionar `POSTGRES_PASSWORD`, `OWNER_DB_PASSWORD`, `APP_DB_PASSWORD`, `BACKUP_PASSPHRASE` e chaves `RCLONE_CONFIG_OFFSITE_*` (Cloudflare R2 / S3).
   - Rotacionar chaves SSH do VPS, senha do painel Coolify e verificar usuários/chaves autorizadas em `~/.ssh/authorized_keys`.
   - Guardar cópia offline segura das novas chaves fora do VPS.

### Fase 3 — Erradicação, recuperação e validação

1. Identificar e corrigir a causa raiz (patch de código, correção de configuração, atualização do sistema operacional ou endurecimento de firewall/SSH).
2. Se houver corrupção de dados ou ransomware, executar restauração limpa a partir de cópia externa íntegra seguindo o [runbook de restauração de respaldos](../13-runbook-restauracion-respaldos.md).
3. Validar antes de liberar o uso às clínicas:
   - `GET /api/health` retorna HTTP `200`, `database.rlsEnforced: true`, `psychologyEncryption.ok: true`, `backup.status: "ok"`.
   - Conferir que nenhuma função `SECURITY DEFINER` pertence a papel indevido (consulta em `docs/09` §3).
   - Executar um backup completo imediato (local e off-site) após a estabilização.
4. Conduzir revisão pós-incidente (*post-mortem*) em até **10 dias úteis** e atualizar este plano, o [RIPD](./ripd-curadesk.md) e os testes automatizados.

---

## 5. Prazos legais e fluxo de comunicação

| Marco | Prazo | Responsável | Base contratual / legal |
| :-- | :-- | :-- | :-- |
| **Aviso inicial do Operador à Clínica** | Sem demora indevida e em até **[24 horas]** da ciência pelo CuraDesk | CuraDesk (Operador) | DPA, cláusula 7.1 |
| **Complementação técnica à Clínica** | Contínua, à medida que a apuração avançar (sempre antes do vencimento dos prazos da ANPD) | CuraDesk (Operador) | DPA, cláusulas 7.2 e 7.3 |
| **Comunicação inicial à ANPD** (se houver risco ou dano relevante) | **3 (três) dias úteis** contados da ciência pela Clínica | Clínica (Controladora) | LGPD, art. 48; Resolução CD/ANPD nº 15/2024, art. 6º |
| **Comunicação aos Titulares afetados** (se houver risco ou dano relevante) | **3 (três) dias úteis** contados da ciência pela Clínica | Clínica (Controladora) | LGPD, art. 48; Resolução CD/ANPD nº 15/2024, art. 9º |
| **Complementação de informações à ANPD** (se a comunicação inicial foi preliminar) | **20 (vinte) dias úteis** contados da comunicação inicial | Clínica (Controladora), com apoio do CuraDesk | Resolução CD/ANPD nº 15/2024, art. 6º, § 3º |
| **Guarda do Registro Interno de Incidentes** (inclusive os não comunicados à ANPD) | **Mínimo de 5 (cinco) anos** contados da data do registro | CuraDesk e Clínica (cada qual o seu registro) | Resolução CD/ANPD nº 15/2024, art. 10 **[CONFIRMAR COM ADVOGADO]**; DPA, cláusula 7.4 |

> **Atenção sobre Agentes de Tratamento de Pequeno Porte (Resolução CD/ANPD nº 2/2022 e nº 15/2024):** embora a regulamentação preveja prazo em dobro (6 dias úteis) para agentes de pequeno porte, esse enquadramento **não se aplica** quando há tratamento de **alto risco** (como larga escala de dados sensíveis de saúde ou que afetem significativamente direitos fundamentais). **[CONFIRMAR COM O(A) ADVOGADO(A) SE ALGUMA CLÍNICA SE ENQUADRA]**. Como padrão operacional seguro, este plano adota o prazo de **3 dias úteis**.

---

## 6. Modelos prontos para uso

### Modelo A — Notificação do CuraDesk (Operador) à Clínica (Controladora) — até 24 h

```text
Assunto: [URGENTE — INCIDENTE DE SEGURANÇA] Notificação LGPD (DPA Cláusula 7) — Ref. INC-[AAAA-NNN]
De: [ENCARREGADO / SEGURANÇA CURADESK <privacidade@curadesk.com.br>]
Para: [ENCARREGADO DA CLÍNICA] <[E-MAIL]> · Cópia: [REPRESENTANTE LEGAL DA CLÍNICA]

Prezado(a) [NOME DO ENCARREGADO / REPRESENTANTE DA CLÍNICA],

Em cumprimento à cláusula 7 do Contrato de Tratamento de Dados Pessoais (DPA) e ao art. 48 da LGPD, comunicamos a ocorrência de incidente de segurança envolvendo dados tratados em nome da [RAZÃO SOCIAL DA CLÍNICA].

1. Identificação do incidente
- Código interno CuraDesk: INC-[AAAA-NNN]
- Tipo de comunicação: [ ] Inicial (preliminar)   [ ] Complementar
- Severidade atribuída: [S1 Crítico / S2 Alto / S3 Médio]
- Data e hora estimadas da ocorrência: [DD/MM/AAAA HH:MM (America/Bahia)]
- Data e hora da ciência pelo CuraDesk: [DD/MM/AAAA HH:MM (America/Bahia)]

2. Descrição e natureza do incidente
[Descrever objetivamente o que ocorreu, qual propriedade foi afetada — confidencialidade, integridade, disponibilidade ou autenticidade — e qual sistema/componente foi envolvido.]

3. Escopo de titulares e dados potencialmente afetados
- Quantidade aproximada de titulares afetados: [NÚMERO ou "em apuração"]
- Categorias de titulares: [ ] Pacientes  [ ] Crianças/adolescentes  [ ] Idosos  [ ] Profissionais/usuários
- Categorias de dados envolvidos:
  [ ] Dados cadastrais (identificação, CPF, contato, endereço)
  [ ] Dados sensíveis de saúde (prontuário médico, exames, receitas, laudos, anexos, TCLE)
  [ ] Registros de psicologia (informar se estavam cifrados em AES-256-GCM e se a chave foi comprometida)
  [ ] Dados financeiros (recibos/pagamentos)
  [ ] Dados de autenticação/acesso (e-mail, sessões, logs)

4. Consequências prováveis
[Descrever riscos técnicos identificados — ex.: acesso indevido a documento, indisponibilidade temporária, etc.]

5. Medidas técnicas já adotadas pelo CuraDesk
- [Ex.: revogação de sessões e bloqueio da conta X às HH:MM]
- [Ex.: preservação da trilha de auditoria e logs forenses]
- [Ex.: rotação de credenciais / suspensão de link público]

6. Medidas recomendadas à Clínica (Controladora)
- Avaliar, com seu Encarregado e assessoria jurídica, a obrigação de comunicação à ANPD e aos titulares em até 3 (três) dias úteis contados da ciência (Resolução CD/ANPD nº 15/2024).
- [Ações específicas recomendadas: ex.: orientar usuário X, verificar terminal Y, etc.]

7. Contato dedicado do CuraDesk para suporte contínuo
- Nome: [NOME]
- E-mail: [E-MAIL]
- Telefone/WhatsApp: [TELEFONE]
- Próxima atualização prevista: [DD/MM/AAAA HH:MM]

Atenciosamente,
[NOME] — [CARGO / ENCARREGADO]
[RAZÃO SOCIAL DO CURADESK]
```

---

### Modelo B — Checklist de comunicação da Clínica (Controladora) à ANPD (Resolução CD/ANPD nº 15/2024)

Utilizar como roteiro de preenchimento no canal oficial da ANPD (`https://www.gov.br/anpd`, peticionamento eletrônico / formulário de comunicação de incidente vigente), revisado pelo(a) advogado(a) da Clínica:

- [ ] **1. Identificação do Controlador:** razão social, CNPJ, endereço, CNES (se aplicável), ramo de atividade (serviços de saúde) e porte.
- [ ] **2. Identificação do Encarregado (DPO):** nome completo, e-mail e telefone publicados, além do representante legal/procurador que protocola.
- [ ] **3. Identificação do Operador envolvido (quando aplicável):** `[RAZÃO SOCIAL DO CURADESK]`, `[CNPJ]`, papel desempenhado.
- [ ] **4. Datas relevantes:** data da ocorrência (ou período estimado), data da ciência pelo Controlador e, se ultrapassar 3 dias úteis, **justificativa fundamentada** do motivo da demora.
- [ ] **5. Natureza do incidente:** violação de confidencialidade, integridade, disponibilidade e/ou autenticidade; causa raiz (ex.: erro humano, ataque externo, falha de configuração, perda de dispositivo).
- [ ] **6. Categorias e quantidade de dados afetados:** discriminar dados pessoais comuns, **dados sensíveis de saúde**, **registros psicológicos** (indicando se protegidos por criptografia AES-256-GCM e se a chave permaneceu segura), dados de autenticação e dados financeiros.
- [ ] **7. Quantidade e perfil de titulares afetados:** número exato ou estimado; informar expressamente se inclui **crianças, adolescentes ou idosos**.
- [ ] **8. Riscos e possíveis impactos aos titulares:** descrição objetiva das consequências prováveis (discriminação, constrangimento, exposição de sigilo médico/psicológico, fraude documental, etc.).
- [ ] **9. Medidas de segurança prévias ao incidente:** citar controles técnicos existentes (RLS forçada, Argon2id, MFA obrigatório, AES-256-GCM em psicologia, imutabilidade, auditoria append-only — ver Anexo II do DPA).
- [ ] **10. Medidas adotadas após o incidente para reverter ou mitigar efeitos:** contenção, revogação de acessos/links, rotação de chaves, comunicação aos titulares, ações preventivas futuras.
- [ ] **11. Declaração de comunicação aos titulares:** informar data, canal utilizado (e-mail, WhatsApp, telefone, site/recepção) e anexar cópia do comunicado enviado.
- [ ] **12. Caráter da comunicação:** marcar se é **completa** ou **preliminar** (caso preliminar, controlar o prazo de **20 dias úteis** para complementação).

---

### Modelo C — Comunicação da Clínica (Controladora) aos Titulares afetados (Resolução CD/ANPD nº 15/2024, art. 9º)

> Enviar de forma **direta e individualizada** (e-mail, WhatsApp oficial da clínica, telefone ou correspondência) sempre que possível identificar os titulares; usar divulgação ampla (site, aviso na recepção) apenas se o contato direto for inviável. Redigir em linguagem simples e acessível.

```text
Assunto: Aviso importante sobre a segurança dos seus dados pessoais — [NOME DA CLÍNICA]

Prezado(a) [NOME DO(A) PACIENTE OU RESPONSÁVEL LEGAL],

A [RAZÃO SOCIAL DA CLÍNICA] informa que, em [DATA DA CIÊNCIA], tomou conhecimento de um incidente de segurança ocorrido em [DATA DA OCORRÊNCIA] que envolveu dados pessoais mantidos sob nossa responsabilidade.

1. O que aconteceu
[Explicação clara, honesta e sem jargão técnico excessivo do ocorrido.]

2. Quais dados seus foram envolvidos
[Listar de forma específica: ex.: nome, CPF, telefone, documento emitido em DD/MM/AAAA, informações clínicas do atendimento de DD/MM/AAAA. Deixar claro quais dados NÃO foram afetados — por exemplo, se registros de psicologia ou dados financeiros não foram atingidos.]

3. Quais são os possíveis riscos
[Explicar de forma direta: ex.: possibilidade de contato fraudulento usando seus dados de identificação, ou exposição indevida de informação de saúde.]

4. O que a Clínica já fez para proteger você
- [Ex.: bloqueamos imediatamente o acesso indevido e invalidamos o link/conta afetada.]
- [Ex.: comunicamos o ocorrido à Autoridade Nacional de Proteção de Dados (ANPD) em DD/MM/AAAA.]
- [Ex.: reforçamos os controles internos com a plataforma CuraDesk para evitar repetição.]

5. O que recomendamos que você faça
- [Ex.: desconfie de mensagens ou ligações pedindo senhas, pagamentos ou confirmação de dados em nome da clínica fora dos nossos canais oficiais.]
- [Ex.: caso receba qualquer contato suspeito, avise-nos imediatamente.]

6. Como falar conosco
Para esclarecimentos, dúvidas ou exercício dos seus direitos previstos na LGPD, entre em contato com o(a) nosso(a) Encarregado(a) pelo Tratamento de Dados:
- Nome: [NOME DO(A) ENCARREGADO(A) DA CLÍNICA]
- E-mail: [E-MAIL]
- Telefone/WhatsApp: [TELEFONE]
- Endereço: [ENDEREÇO DA CLÍNICA]

Lamentamos o ocorrido e permanecemos à disposição para prestar todo o apoio necessário.

[CIDADE]/BA, [DATA]
[NOME DA CLÍNICA]
```

---

### Modelo D — Registro Interno de Incidentes de Segurança (Guarda mínima: 5 anos)

Manter este registro em repositório seguro com controle de acesso restrito ao Encarregado e à equipe técnica (fora de diretórios públicos), preservando cada entrada por no mínimo **5 (cinco) anos** contados da data do registro (Resolução CD/ANPD nº 15/2024, art. 10; DPA, cláusula 7.4), **inclusive para incidentes não comunicados à ANPD**.

| Campo | Preenchimento |
| :-- | :-- |
| **ID do incidente** | `INC-AAAA-NNN` |
| **Data/hora da ocorrência (estimada)** | `AAAA-MM-DD HH:MM (America/Bahia)` |
| **Data/hora da ciência (CuraDesk)** | `AAAA-MM-DD HH:MM (America/Bahia)` |
| **Clínica(s) afetada(s)** | `[slug / clinic_id / razão social]` |
| **Severidade** | `[S1 / S2 / S3 / S4]` |
| **Fonte de detecção** | `[/api/health / audit_logs / backup / VPS / relato]` |
| **Descrição resumida e causa raiz** | `[Descrição técnica sem incluir PHI desnecessária]` |
| **Categorias de dados e nº aproximado de titulares** | `[Cadastrais / Saúde / Psicologia / Financeiro / Acesso · N titulares · inclui menores/idosos?]` |
| **Data/hora da notificação à Clínica (Controladora)** | `AAAA-MM-DD HH:MM` (cumpriu 24 h? Sim/Não) |
| **Comunicação à ANPD e aos Titulares (decisão da Controladora)** | `[Sim — protocolo ANPD nº ... em DD/MM/AAAA] / [Não — registrar justificativa fundamentada da ausência de risco ou dano relevante]` |
| **Medidas de contenção e mitigação adotadas** | `[Lista cronológica de ações e comandos]` |
| **Evidências preservadas (local e SHA-256)** | `[Referência ao pacote forense]` |
| **Ações corretivas/preventivas e responsável** | `[Tickets / alterações de código ou infraestrutura / prazo]` |
| **Data de encerramento e aprovação** | `AAAA-MM-DD · [Responsável Técnico] · [Encarregado]` |
| **Prazo mínimo de guarda deste registro até** | `[Data do registro + 5 anos]` |
