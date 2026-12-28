# Relatório de Impacto à Proteção de Dados Pessoais (RIPD — LGPD, Art. 38) — Plataforma CuraDesk

> **MINUTA PARA REVISÃO JURÍDICA — NÃO É ACONSELHAMENTO JURÍDICO.**
> Rascunho técnico-jurídico elaborado a partir da arquitetura e dos controles efetivamente verificados no repositório do CuraDesk em 28/12/2026. Deve ser revisado pelo(a) advogado(a) (OAB) e pelo Encarregado antes de aprovação formal e eventual apresentação à ANPD. Os trechos entre colchetes (`[...]`) indicam dados, decisões ou validações pendentes.
>
> **Nota de papel (Operador × Controlador):** nos termos do art. 38 da LGPD, a obrigação formal de elaborar o RIPD recai sobre o **Controlador** (cada clínica cliente). Este documento é mantido pelo **CuraDesk (Operador)** como base técnica e de avaliação de riscos da Plataforma (DPA, cláusula 3, *e*), para subsidiar o RIPD de cada clínica — em especial da clínica piloto (**Clínica Chang**).

**Versão:** [0.1 — minuta] · **Data-base técnica:** 28/12/2026 · **Status:** Aguardando revisão jurídica (OAB) e decisão sobre riscos residuais

---

## 1. Identificação dos agentes e do documento

| Campo | Informação |
| :-- | :-- |
| **Sistema avaliado** | Plataforma **CuraDesk** — gestão clínica e Prontuário Eletrônico multiclínica (Next.js 15 + PostgreSQL 16 + armazenamento local + réplica cifrada R2) |
| **Operador** | **[RAZÃO SOCIAL DO CURADESK]**, CNPJ **[CNPJ DO CURADESK]**, Encarregado: **[NOME / E-MAIL]** |
| **Controlador de referência (piloto)** | **[RAZÃO SOCIAL DA CLÍNICA — ex.: Clínica Chang]**, CNPJ **[CNPJ]**, Encarregado: **[NOME / E-MAIL]** |
| **Escopo deste RIPD** | Ciclo completo de tratamento de dados pessoais e sensíveis nas operações OP-01 a OP-09 descritas no [ROPA (Art. 37)](./registro-de-operacoes-art37.md) |

---

## 2. Justificativa da elaboração do RIPD (critérios de alto risco)

A elaboração deste RIPD é recomendada e necessária antes da operação em escala real porque o tratamento realizado por meio do CuraDesk reúne múltiplos fatores de **alto risco** reconhecidos pela LGPD e pela ANPD (Resolução CD/ANPD nº 2/2022, art. 4º):

1. **Dados pessoais sensíveis de saúde** (LGPD, art. 5º, II): prontuário médico longitudinal, diagnósticos CID-10/CIAP-2, alergias, exames, laudos e imagens de ultrassonografia, prescrições controladas e imunoterapia.
2. **Dados sob sigilo profissional reforçado:** registros documentais de sessões de **psicologia** (Resoluções CFP nº 01/2009 e nº 06/2019), cujo vazamento pode causar dano moral, psicológico e discriminatório grave.
3. **Titulares vulneráveis:** atendimento de **crianças, adolescentes** (LGPD, art. 14 — incluindo módulo de Pediatria) e **idosos** (prioridade legal).
4. **Arquitetura multiclínica compartilhada (SaaS):** múltiplas clínicas controladoras compartilham o mesmo banco de dados e servidor de aplicação, exigindo garantias rigorosas de isolamento lógico e de armazenamento.
5. **Transferência internacional de cópias de segurança:** réplica off-site atualmente configurada para **Cloudflare R2** (sem região no Brasil), atraindo a incidência do art. 33 da LGPD e da Resolução CD/ANPD nº 19/2024.
6. **Persistência obrigatória de longo prazo:** guarda legal mínima de **20 anos** (Lei nº 13.787/2018), ampliando a janela temporal de custódia.

---

## 3. Descrição sistêmica, necessidade e proporcionalidade

### 3.1. Fluxo de dados e arquitetura real (28/12/2026)

- **Entrada de dados:** formulários autenticados da clínica (recepção, consultórios médicos, consultório de psicologia, administração, caixa opcional) e links públicos autenticados por token de 256 bits (`/cadastro`, `/termo`, `/documento`).
- **Processamento e armazenamento primário:** aplicação Next.js (`app`, usuário não-root `nextjs`) conectada ao PostgreSQL 16 (`db`, rede interna privada) exclusivamente por meio do papel restrito **`clinica_chang_app`** (sem superusuário nem `BYPASSRLS`). Arquivos binários residem nos volumes Docker `clinica_chang_attachments` e `clinica_chang_documents`, sob chaves opacas prefixadas por clínica (`clinics/{clinic_id}/...`).
- **Armazenamento transitório no cliente:** somente o editor de prontuário **médico** grava cópia local cifrada em `IndexedDB` (AES-256-GCM, chave não extraível, TTL de 24 h, apagamento total no logout) exclusivamente quando o salvamento no servidor falha. O espaço de **psicologia nunca grava rascunhos locais**.
- **Cópias de segurança:** serviço `backup` realiza dump diário (`pg_dump` + `tar.gz` de anexos e documentos) com retenção local de 30 dias em `clinica_chang_backups` (sem criptografia local) e réplica externa diária cifrada com **GPG (AES-256)** via `rclone` para **Cloudflare R2**.

### 3.2. Avaliação de necessidade, adequação e minimização (LGPD, art. 6º)

- **Finalidade e adequação:** todos os dados coletados destinam-se à assistência em saúde, faturamento/recibos opcionais e obrigações regulatórias (CFM, CFP, e-SUS/CadSUS, LGPD). Não há uso secundário, publicidade, monetização nem envio a serviços de IA de terceiros.
- **Minimização:** campos não essenciais do cadastro são opcionais; `rate_limit_counters` grava apenas hash SHA-256 (sem IP em claro); `user_remembered_devices` grava apenas rótulo de navegador/SO (sem IP); a TV da sala de espera exibe nomes abreviados por padrão (`tv_show_full_names_enabled = false`); logs técnicos são proibidos de conter PII/PHI (`no-console: "error"` e redação).
- **Direitos dos titulares:** implementados via ciência e consentimentos opcionais append-only (`patient_privacy_records`), aviso público por clínica (`/privacidade/[clinicSlug]`), bandeja de solicitações Art. 18 (`/admin/privacidade`, `data_subject_requests`) com alerta de 15 dias, Declaração Completa Art. 19 II em PDF e exportação de prontuário em PDF e JSON estruturado (`schemaVersion: "1.0"`).

---

## 4. Metodologia de avaliação de riscos

Cada cenário é avaliado em duas etapas: **Risco Inerente** (sem os controles específicos do CuraDesk) e **Risco Residual** (considerando os controles efetivamente implantados em 28/12/2026), usando as escalas **Baixo**, **Médio**, **Alto** e **Crítico** para Probabilidade (P) e Impacto (I).

---

## 5. Matriz de riscos, mitigações existentes e riscos residuais

### R-01 — Acesso não autorizado a prontuários por comprometimento de conta ou compartilhamento de credenciais

- **Descrição:** terceiros ou colaboradores sem necessidade clínica acessam dados sensíveis usando senha vazada, sessão abandonada em terminal compartilhado ou conta compartilhada.
- **Risco inerente:** P: Alto · I: Crítico (**Crítico**).
- **Controles já implantados no repositório:**
  - Contas individuais por e-mail; senhas com mínimo de 10 caracteres e hash **Argon2id**; troca obrigatória de senha temporária (`must_change_password`).
  - **MFA TOTP obrigatório** para `ADMIN`, `DOCTOR` e `PSYCHOLOGIST` (segredo cifrado com AES-256-GCM / `MFA_ENCRYPTION_KEY`; códigos de recuperação em hash de uso único).
  - Rate limiting por conta e por IP; bloqueio automático de tela no servidor (15 min recepção / 30 min consultórios) e expiração absoluta de 12 h; revogação automática de dispositivos lembrados em qualquer alteração sensível da conta.
  - RBAC estrito por perfil (recepção e administração sem perfil clínico não acessam conteúdo clínico); acesso médico fora do atendimento exige motivo registrado em `chart_access_grants`.
  - Aceitação obrigatória e versionada dos Termos de Uso (`user_terms_acceptances`) e trilha de auditoria atômica (`audit_logs`) em leituras e escritas.
- **Risco residual:** P: Baixo · I: Alto (**Médio**) — dependente de disciplina operacional na clínica (não compartilhar senhas, usar logout em terminais compartilhados e adotar MFA também para `SECRETARY`).

---

### R-02 — Vazamento de dados entre clínicas (quebra de isolamento multiclínica)

- **Descrição:** falha de código, consulta sem filtro ou erro de configuração expõe pacientes ou prontuários de uma clínica a usuários de outra clínica.
- **Risco inerente:** P: Médio · I: Crítico (**Crítico**).
- **Controles já implantados no repositório:**
  - **`FORCE ROW LEVEL SECURITY`** em todas as tabelas de clínica, `psychology_records`, `audit_logs` e `clinics`, com política restritiva `tenant_isolation` baseada em `app_current_clinic_id()` transacional (`TenantScope`).
  - Aplicação roda exclusivamente com o papel **`clinica_chang_app`** (sem superusuário nem `BYPASSRLS`); credenciais de `clinica_chang_owner` são removidas do ambiente antes de iniciar o servidor web.
  - **Guarda fail-closed:** o servidor **recusa iniciar** se `DATABASE_URL` ignorar RLS, e `GET /api/health` responde `503` com `database.rlsEnforced: false`.
  - Chaves estrangeiras compostas `(clinic_id, id)` em todo relacionamento entre tabelas de clínica; armazenamento de documentos e anexos isolado por prefixo `clinics/{clinic_id}/` com validação antes de leitura.
  - Testes automatizados de classificação e propriedade de funções `SECURITY DEFINER` (`tenancy-classification.ddl.test.ts`, `migration-owner.ddl.test.ts`).
- **Risco residual:** P: Muito Baixo · I: Crítico (**Baixo**).

---

### R-03 — Acesso indevido ou divulgação de registros psicológicos (violação CFP)

- **Descrição:** administrador, médico, secretária, outro psicólogo ou administrador de banco de dados acessa o conteúdo das sessões de psicologia.
- **Risco inerente:** P: Médio · I: Crítico (**Crítico**).
- **Controles já implantados no repositório:**
  - Tabela, repositório e rotas dedicados (`psychology_records`, `psychology_record_addendums`), fisicamente separados de `clinical_records`.
  - **RLS forçada dupla** exigindo simultaneamente `clinic_id` **e** `psychologist_id` do profissional autenticado com CRP ativo.
  - **Criptografia em nível de aplicação AES-256-GCM** (`src/lib/psychology/crypto.ts`) com IV aleatório de 96 bits, tag GCM de 128 bits e chave `PSYCHOLOGY_ENCRYPTION_KEY` mantida fora do banco de dados.
  - Exclusão total de psicologia das exportações médicas em PDF e JSON e dos rascunhos locais no navegador (`psychology/isolation.test.ts`).
  - MFA TOTP obrigatório e auditoria atômica de leituras e tentativas negadas.
- **Risco residual:** P: Muito Baixo · I: Crítico (**Baixo**) — exposição técnica só ocorreria mediante comprometimento simultâneo do banco e da chave `PSYCHOLOGY_ENCRYPTION_KEY` no VPS/Coolify (ver R-07).

---

### R-04 — Exposição de rascunhos clínicos offline no navegador

- **Descrição:** rascunho de evolução médica salvo localmente no navegador durante queda de rede é acessado por outra pessoa que utilize o mesmo computador.
- **Risco inerente:** P: Médio · I: Alto (**Alto**).
- **Controles já implantados no repositório:**
  - Armazenamento em `IndexedDB` **criptografado com AES-256-GCM** via Web Crypto API, usando `CryptoKey` **não extraível** por `(userId, clinicId)` e AAD vinculando usuário, clínica e atendimento (`src/lib/client/local-draft/local-draft-vault.ts`).
  - Expiração automática em **24 horas** (varredura horária), remoção imediata ao salvar/assinar no servidor e **apagamento total** de cópias e chaves no logout (`wipeLocalDrafts()`).
  - Regra ESLint `no-restricted-globals` impede qualquer outro módulo de acessar `indexedDB`.
  - **Psicologia totalmente excluída** deste mecanismo.
- **Risco residual:** P: Baixo · I: Médio (**Baixo/Médio**) — a chave reside no perfil do navegador do sistema operacional até o logout ou 24 h; não protege contra malware no terminal ou acesso físico a um perfil de sistema operacional deixado desbloqueado.

---

### R-05 — Transferência internacional de dados em cópias externas sem cláusulas-padrão ANPD (Cloudflare R2 — Art. 33)

- **Descrição:** as cópias de segurança externas são enviadas ao **Cloudflare R2** (fora do Brasil). Embora criptografadas antes do envio, a LGPD não exclui dados criptografados do conceito de transferência internacional, e o DPA padrão da Cloudflare (v6.4) **não incorpora** as cláusulas-padrão contratuais da **Resolução CD/ANPD nº 19/2024** (cujo prazo de adequação venceu em 23/08/2025).
- **Risco inerente:** P: Alto (regulatório) · I: Alto (**Alto**).
- **Controles já implantados no repositório:**
  - Criptografia local **GPG (AES-256)** antes da saída do servidor (`docker/backup.sh`), com `BACKUP_PASSPHRASE` mantida exclusivamente fora da Cloudflare — minimizando drasticamente o risco de exposição de confidencialidade a terceiros.
  - Arquitetura desacoplada via `rclone` (permite migrar para bucket S3 no Brasil apenas trocando variáveis `RCLONE_CONFIG_OFFSITE_*`).
- **Risco residual:** P: **Alto (conformidade jurídica Art. 33)** · I: **Alto (sanções ANPD)** — **risco regulatório aberto** que exige decisão jurídica formal ou migração do bucket externo para o Brasil (ex.: AWS S3 `sa-east-1` ou provedor S3 nacional).

---

### R-06 — Cópias de segurança locais sem criptografia e criptografia de disco do VPS não confirmada

- **Descrição:** os arquivos gerados pelo serviço `backup` no volume local `clinica_chang_backups` (`db-*.dump`, `attachments-*.tar.gz`, `documents-*.tar.gz`) ficam **sem criptografia adicional** no servidor (embora psicologia permaneça cifrada dentro do dump e o container use `umask 077`). Além disso, não há confirmação formal de criptografia em repouso do disco do VPS Hostinger.
- **Risco inerente:** P: Médio · I: Crítico (**Alto**).
- **Controles já implantados no repositório:**
  - Volume de backups montado apenas no container `backup` (a aplicação `app` lê apenas `status.json` em volume separado somente-leitura); `umask 077`; rotação automática de 30 dias.
  - Registros de psicologia e segredos MFA permanecem cifrados em AES-256-GCM dentro do dump.
- **Risco residual:** P: Médio · I: Alto (**Alto**) — **mitigação planejada nos Tickets 8 e 9** (criptografar também as cópias locais e confirmar/ativar criptografia de disco/volumes no VPS).

---

### R-07 — Comprometimento do servidor VPS Hostinger / painel Coolify / acesso root

- **Descrição:** invasão do sistema operacional do VPS (`srv1936221.hstgr.cloud`) ou do painel Coolify permite leitura de variáveis de ambiente (`PSYCHOLOGY_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY`, `BACKUP_PASSPHRASE`), banco de dados e volumes locais. Adicionalmente, a localização física do datacenter do VPS ainda precisa ser confirmada para fins do art. 33.
- **Risco inerente:** P: Médio · I: Crítico (**Crítico**).
- **Controles já implantados no repositório:**
  - Container `app` roda como usuário não-root (`nextjs:nodejs`); PostgreSQL `db` isolado em rede interna sem porta exposta ao host; HTTPS obrigatório com HSTS, CSP e cabeçalhos anti-framing via Traefik; checklist de endurecimento do VPS em `docs/09` §7 (SSH somente por chaves, `PermitRootLogin no`, UFW, `unattended-upgrades`, 2FA no Coolify).
- **Risco residual:** P: Baixo/Médio · I: Crítico (**Alto**) — exige comprovação contínua do checklist de `docs/09` §7, inventário nominal de quem possui acesso root/Coolify e confirmação do datacenter em São Paulo/BR.

---

### R-08 — Exposição via links públicos (`/cadastro`, `/termo`, `/documento`), painel de TV ou ditado por voz

- **Descrição:** interceptação ou envio incorreto de link público pelo WhatsApp da recepção; exposição de nome completo de paciente na sala de espera; envio de áudio clínico ao fornecedor do navegador via ditado por voz.
- **Risco inerente:** P: Médio · I: Alto (**Alto**).
- **Controles já implantados no repositório:**
  - Tokens aleatórios de 256 bits armazenados apenas como SHA-256; validade curta (24 h pré-cadastro/TCLE; 72 h padrão e 30 dias máx. documentos); desafio dos 4 últimos dígitos do CPF com limite de 5 tentativas para download de documentos; rate limit por token.
  - `tv_show_full_names_enabled` e `voice_dictation_enabled` movidos para configuração por clínica em `clinics`, ambos **`false` por padrão**, com aviso explícito de risco LGPD e auditoria ao ativar (`CLINIC_SETTINGS_UPDATED`).
- **Risco residual:** P: Baixo · I: Médio (**Baixo/Médio**) — depende de conferência do número de WhatsApp pela recepção antes do envio manual e de manter as flags opcionais desativadas no piloto.

---

### R-09 — Perda de disponibilidade, integridade do prontuário ou perda de chaves criptográficas

- **Descrição:** falha de disco/servidor, corrupção de PDFs emitidos ou perda definitiva de `PSYCHOLOGY_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY` ou `BACKUP_PASSPHRASE`.
- **Risco inerente:** P: Médio · I: Crítico (**Crítico**).
- **Controles já implantados no repositório:**
  - Imutabilidade por trigger e SHA-256 em prontuários, adendos e PDFs emitidos (`clinical_document_files` com escrita única e verificação de integridade em cada download).
  - Backup diário local + réplica externa cifrada em R2; monitoramento em `/api/health` e alertas na tela de Administração; runbook de restauração documentado e ensaiado (`docs/13`).
- **Risco residual:** P: Baixo · I: Crítico (**Médio**) — exige guarda offline redundante das três chaves/senhas críticas fora do VPS e execução do teste trimestral de restauração da cópia externa.

---

### R-10 — Dificuldade técnica de devolução e eliminação seletiva de uma clínica ao fim do contrato (DPA Cláusula 10)

- **Descrição:** ao encerrar o contrato de uma clínica em ambiente multiclínica, o operador precisa exportar integralmente seus dados (com tratamento segregado de psicologia) e eliminá-los de forma verificável da produção e das cópias de segurança.
- **Risco inerente:** P: Médio · I: Alto (**Alto**).
- **Controles já implantados no repositório:**
  - Isolamento por `clinic_id` no banco e por prefixo `clinics/{clinic_id}/` nos volumes de documentos e anexos; suspensão instantânea via `clinic-admin suspend`.
- **Risco residual:** P: Médio · I: Alto (**Alto**) — **pendente de implementação** a CLI de exportação integral e eliminação verificável por clínica (**Ticket 7**) e a definição de estratégia de expiração/separação de backups por clínica (**Ticket 8**).

---

## 6. Plano de ação para riscos residuais (antes da expansão além do piloto)

| Prioridade | Ação | Riscos mitigados | Responsável | Referência | Prazo-alvo |
| :-- | :-- | :-- | :-- | :-- | :-- |
| **1 (Crítica)** | Revisão jurídica OAB de toda a pasta `docs/legal/` (bases legais, prazo 20 anos vs. permanente CFM, R2 Art. 33, DPA, Termos, Aviso, Plano de Incidentes, ROPA, RIPD, Retenção) | R-05, conformidade geral | Operador + Advogado(a) OAB | `00-nota-para-alejandro.md` §4 | **[DATA — antes de abrir a clínicas externas]** |
| **2 (Crítica)** | Confirmar no hPanel da Hostinger se o VPS `srv1936221.hstgr.cloud` está em São Paulo/BR (se estiver fora do Brasil, planejar migração) e validar checklist de segurança de `docs/09` §7 | R-05, R-07 | Operador Técnico | `00-nota-para-alejandro.md` §3.2 | **[DATA]** |
| **3 (Alta)** | Resolver transferência internacional dos backups: adotar mecanismo válido do Art. 33 para R2 (se viável juridicamente) **ou** migrar `RCLONE_CONFIG_OFFSITE_*` para bucket S3 localizado no Brasil (`sa-east-1` ou nacional) | R-05 | Operador + Advogado(a) OAB | Ticket 8 | **[DATA]** |
| **4 (Alta)** | Criptografar também as cópias de segurança locais em `docker/backup.sh` e avaliar criptografia de disco/volumes no VPS; documentar lista nominal de acesso root/Coolify | R-06, R-07 | Operador Técnico | Tickets 8 e 9 | **[DATA]** |
| **5 (Alta)** | Implementar CLI de exportação completa e eliminação verificável por clínica (DPA cláusula 10) e definir política de expiração de backups na rescisão | R-10 | Engenharia CuraDesk | Tickets 7 e 8 | **[DATA]** |
| **6 (Média)** | Formalizar ato de designação do Encarregado (Res. CD/ANPD nº 18/2024) do CuraDesk e da Clínica Chang; manter teste trimestral documentado de restauração da cópia externa | R-09, governança | Operador + Clínica | `00-nota-para-alejandro.md` §3.4 | **[DATA]** |
| **7 (Média)** | Avaliar utilitário de recifrado (*re-encrypt*) em lote para `psychology_records` após rotação de `PSYCHOLOGY_ENCRYPTION_KEY` e suporte a rotação de `MFA_ENCRYPTION_KEY` | R-03, R-07 | Engenharia CuraDesk | Plano de Incidentes §4 | **[DATA — pós-piloto]** |

---

## 7. Parecer do Encarregado e registro de aprovações

- **Parecer do Encarregado do CuraDesk:** _[Pendente de preenchimento após revisão jurídica OAB e fechamento dos itens 1 a 4 do Plano de Ação.]_
- **Parecer do Encarregado da Clínica (Controladora):** _[A ser preenchido pela clínica ao incorporar este documento ao seu RIPD.]_

| Versão | Data | Autor / Revisor | Resumo das alterações |
| :-- | :-- | :-- | :-- |
| 0.1 (minuta) | 28/12/2026 | Elaboração técnica (repositório CuraDesk) | Primeira versão completa alinhada à arquitetura real em 28/12/2026 |
| [1.0] | [DATA] | [Advogado OAB / Encarregado] | [Revisão jurídica e aprovação inicial] |
