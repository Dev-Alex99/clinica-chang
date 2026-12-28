# Registro das Operações de Tratamento de Dados Pessoais (ROPA — LGPD, Art. 37) — CuraDesk

> **MINUTA PARA REVISÃO JURÍDICA — NÃO É ACONSELHAMENTO JURÍDICO.**
> Rascunho técnico elaborado a partir do esquema real do banco de dados, dos serviços e da infraestrutura do CuraDesk em 28/12/2026 (`src/db/schema/`, `docs/06-modelo-de-datos.md` e `docs/09-despliegue-coolify-hostinger.md`). Deve ser revisado por advogado(a) inscrito(a) na OAB antes da aprovação formal como registro do art. 37 da LGPD. Os trechos entre colchetes (`[...]`) indicam dados ou decisões pendentes.

**Versão:** [0.1 — minuta] · **Data-base técnica:** 28/12/2026 · **Próxima revisão prevista:** [DATA — semestral ou a cada mudança relevante]

---

## 1. Identificação do Agente de Tratamento (Operador)

| Campo | Informação |
| :-- | :-- |
| **Razão Social (Operador)** | [RAZÃO SOCIAL DO CURADESK] |
| **CNPJ** | [CNPJ DO CURADESK] |
| **Endereço** | [ENDEREÇO COMPLETO — BAHIA/BRASIL] |
| **Papel predominante na LGPD** | **Operador** (LGPD, art. 5º, VII e art. 39): trata dados de pacientes e equipes das clínicas clientes segundo as instruções documentadas no [DPA](./contrato-de-operador-dpa.md). Atua como **Controlador** apenas para dados administrativos mínimos da própria relação comercial e da conta global de plataforma (ex.: aceitação dos Termos de Uso da Plataforma e gestão contratual das clínicas). |
| **Encarregado pelo Tratamento de Dados (DPO)** | [NOME DO ENCARREGADO DO CURADESK] · [E-MAIL — `PLATFORM_PRIVACY_EMAIL`, padrão `privacidade@curadesk.com.br`] · [TELEFONE] |
| **Controladores atendidos** | Cada clínica cadastrada em `clinics` com DPA assinado (piloto inicial: Clínica Chang, `clinic_id = 00000000-0000-7000-8000-000000000001`). |
| **Ambiente de execução atual** | Hostinger VPS KVM 1 (`srv1936221.hstgr.cloud`) + Coolify + Docker Compose (`app` Next.js 15 + `db` PostgreSQL 16 + `backup`). **[CONFIRMAR LOCALIZAÇÃO DO DATACENTER NO HPANEL: SÃO PAULO/BR OU EXTERIOR]** |

---

## 2. Nota metodológica e tabelas sem dados pessoais

2.1. Este ROPA mapeia **exclusivamente** as operações efetivamente presentes no código e no banco de dados em 28/12/2026. Recursos futuros (como assinatura digital ICP-Brasil PAdES, integrações automáticas de WhatsApp ou ferramentas de IA) **não existem** na plataforma atual e exigirão atualização prévia deste registro e do [RIPD](./ripd-curadesk.md).

2.2. As seguintes tabelas globais de catálogo **não contêm dados pessoais** e são mantidas apenas como referência clínica/técnica: `cid10_codes`, `ciap2_codes`, `observation_codes`, `observation_code_reference_ranges`, `observation_panels`, `observation_panel_members` e `payload_schemas`.

---

## 3. Inventário das Operações de Tratamento (Art. 37)

### OP-01 — Cadastro e Pré-cadastro de Pacientes (Recepção e Link Público `/cadastro`)

| Campo | Detalhamento |
| :-- | :-- |
| **Finalidade** | Identificação unívoca do paciente na clínica (padrão e-SUS APS / CadSUS), registro de responsável legal (menores), contato de emergência, declaração inicial de alergias e registro da ciência do Aviso de Privacidade e consentimentos opcionais. |
| **Tabelas envolvidas** | `patients`, `patient_onboarding_links`, `patient_allergy_reports`, `patient_privacy_records`. |
| **Categorias de titulares** | Pacientes da clínica (incluindo crianças, adolescentes e idosos), responsáveis legais e contatos de emergência. |
| **Dados pessoais comuns** | Nome civil, nome social, CPF, CNS, data de nascimento, sexo biológico, identidade de gênero, nome da mãe, nacionalidade, estado civil, ocupação, telefone/WhatsApp, e-mail, endereço completo (CEP, logradouro, município/IBGE, UF), dados do responsável legal (nome, CPF, parentesco), contato de emergência (nome, telefone), IP no pré-cadastro público. |
| **Dados pessoais sensíveis** | Raça/cor (padrão IBGE / Portaria GM/MS nº 344/2017) e alergias relatadas pelo paciente (`patient_allergy_reports`). |
| **Bases legais propostas (Controladora)** | Cadastro e atendimento: **Art. 7º, V** e **Art. 11, II, *f*** (tutela da saúde); contato de emergência/alergias em urgência: **Art. 11, II, *e*** (proteção da vida); ciência e guarda legal: **Art. 11, II, *a***; menores de 18 anos: **Art. 14** (melhor interesse); consentimentos opcionais (`REMINDERS`, `IMAGE_USE`): **Art. 11, I / Art. 7º, I** (específico e revogável). |
| **Compartilhamento / Terceiros** | **ViaCEP** (consulta server-side apenas do número do CEP, sem qualquer dado identificável do paciente); **WhatsApp** (não integrado: a recepção abre link `wa.me` manualmente no próprio aplicativo da clínica). Sem compartilhamento entre clínicas (`uq_patients_clinic_cpf`). |
| **Retenção** | Enquanto existir prontuário ativo: **mínimo de 20 anos** do último registro (Lei nº 13.787/2018); trigger impede `DELETE` de paciente com registros clínicos. Links de pré-cadastro expiram em 24 h (máx. 7 dias). Ver [Política de Retenção](./politica-de-retencao-e-descarte.md). |
| **Medidas de segurança** | RLS forçada (`tenant_isolation`), token de 256 bits armazenado como SHA-256, rate limit por token e IP, `patient_privacy_records` e `patient_allergy_reports` protegidos contra exclusão/alteração indevida, auditoria atômica (`ONBOARDING_LINK_COMPLETED`, `PATIENT_PRIVACY_RECORDED`). |

---

### OP-02 — Agenda, Recepção, Pré-triagem, Fila e Painel de TV (`/painel`)

| Campo | Detalhamento |
| :-- | :-- |
| **Finalidade** | Agendamento de consultas e exames, controle de horários/bloqueios dos profissionais, recepção e encaminhamento em tempo real (fila e prioridades legais — Lei nº 10.048/2000), pré-triagem de recepção (quando habilitada pela clínica), encaminhamentos internos e chamada audiovisual na sala de espera. |
| **Tabelas envolvidas** | `appointments`, `encounters`, `encounter_triages`, `schedule_blocks`, `professional_schedules`, `rooms`, `specialties`, `internal_referrals`, `tv_display_devices`, `tv_pairing_requests`, `clinics` (`reception_pre_triage_enabled`, `tv_show_full_names_enabled`). |
| **Categorias de titulares** | Pacientes da clínica e profissionais de saúde. |
| **Dados pessoais comuns** | Nome (ou nome social), senha diária da fila (`queue_number`), data/hora de agendamento/chegada/chamada/atendimento, sala, prioridade legal, notas administrativas de recepção. |
| **Dados pessoais sensíveis** | Motivo da consulta (`chief_complaint` na pré-triagem) e sinais vitais de triagem gravados em `observations` (`source = TRIAGE`), além de eventual especialidade médica associada ao atendimento. |
| **Bases legais propostas (Controladora)** | **Art. 7º, V** (execução de contrato) e **Art. 11, II, *f*** (tutela da saúde); prioridades legais: **Art. 11, II, *a***. |
| **Compartilhamento / Terceiros** | Exibição local na sala de espera (TV pareada): por padrão exibe apenas senha e nome abreviado («Maria C.»); nome completo só é exibido se a clínica ativar `clinics.tv_show_full_names_enabled` (`false` por padrão, opt-in auditado com aviso de risco LGPD). |
| **Retenção** | Vínculos de `encounters` e `encounter_triages` acompanham o prontuário (**mínimo de 20 anos**). `tv_pairing_requests` são apagados automaticamente após pareamento ou expiração. |
| **Medidas de segurança** | RLS forçada, bloqueio de edição da pré-triagem após início da consulta (`locked_at` + trigger), pareamento de TV por código temporário e cookie hash SHA-256, SSE (`/api/v1/encounters/stream`) autenticado por clínica, RBAC impedindo recepção de ler prontuário. |

---

### OP-03 — Prontuário Médico, Especialidades, Exames, Observações e Imunoterapia

| Campo | Detalhamento |
| :-- | :-- |
| **Finalidade** | Registro da assistência médica (anamnese, evolução SOAP, sinais vitais, hipóteses diagnósticas CID-10/CIAP-2, formulários de Clínica Geral, Alergologia/Imunologia, Ultrassonografia, Ginecologia/Obstetrícia e Pediatria), acompanhamento de alergias, condições crônicas, medicações, pedidos/resultados de exames, cursos/doses/reações de imunoterapia e armazenamento de imagens/anexos clínicos. |
| **Tabelas envolvidas** | `clinical_records`, `clinical_record_addendums`, `observations`, `patient_allergies`, `patient_conditions`, `patient_medications`, `exam_orders`, `immunotherapy_courses`, `immunotherapy_doses`, `immunotherapy_dose_reactions`, `attachments`, `clinical_record_images`, `clinical_templates`, `chart_access_grants` + volume `clinica_chang_attachments`. |
| **Categorias de titulares** | Pacientes da clínica (inclusive crianças/adolescentes e idosos) e médicos assistentes. |
| **Dados pessoais comuns** | Identificadores de vínculo com o paciente e profissional, datas de consulta/exame/aplicação. |
| **Dados pessoais sensíveis** | Evolução clínica completa (SOAP), sinais vitais, diagnósticos CID-10/CIAP-2, testes alérgicos (Prick Test), dados gineco-obstétricos e pediátricos (crescimento/desenvolvimento), laudos e imagens de ultrassonografia, resultados laboratoriais, histórico de imunoterapia e reações adversas, medicações em uso, alergias confirmadas/suspeitas, justificativa de acesso fora do atendimento (`chart_access_grants`). |
| **Bases legais propostas (Controladora)** | **Art. 11, II, *f*** (tutela da saúde por profissionais de saúde); guarda obrigatória e imutabilidade: **Art. 11, II, *a*** (Lei nº 13.787/2018; Resoluções CFM nº 1.821/2007 e nº 2.381/2024); alergias em urgência: **Art. 11, II, *e***. |
| **Compartilhamento / Terceiros** | **Nenhum serviço de IA de terceiros.** Recurso opcional de **ditado por voz** (`clinics.voice_dictation_enabled`, `false` por padrão): quando ativado pela clínica, usa a API de reconhecimento de voz do navegador do profissional, que pode enviar áudio ao fornecedor do navegador (não passa pelo servidor CuraDesk). **Rascunhos locais no navegador:** somente para prontuário médico quando o salvamento no servidor falha temporariamente (`IndexedDB` cifrado com AES-256-GCM e chave não extraível por usuário/clínica, TTL de 24 h e apagamento total no logout). |
| **Retenção** | **Mínimo de 20 anos** contados do último registro (Lei nº 13.787/2018, art. 6º; nota sobre guarda permanente da Res. CFM nº 1.821/2007 a confirmar com advogado). |
| **Medidas de segurança** | RLS forçada (`tenant_isolation`), acesso restrito a `DOCTOR` com CRM ativo (e motivo auditado em `chart_access_grants` fora do atendimento), MFA TOTP obrigatório, imutabilidade absoluta após assinatura (`SIGNED`) por trigger PostgreSQL + SHA-256 (`content_hash`), adendos e observações *append-only*, chaves opacas sem PHI no armazenamento de anexos (`clinics/{clinic_id}/...`), auditoria atômica de leituras e escritas. |

---

### OP-04 — Prontuário Psicológico Segregado (CRP)

| Campo | Detalhamento |
| :-- | :-- |
| **Finalidade** | Registro documental sigiloso das sessões de psicologia e emissão de declaração psicológica sob responsabilidade exclusiva do(a) psicólogo(a) com CRP ativo, em estrito cumprimento das Resoluções CFP nº 01/2009 e nº 06/2019. |
| **Tabelas envolvidas** | `psychology_records`, `psychology_record_addendums` (e `clinical_documents` do tipo `PSYCHOLOGY_DECLARATION` quando emitido pelo psicólogo). |
| **Categorias de titulares** | Pacientes em atendimento psicológico e psicólogo(a) titular. |
| **Dados pessoais sensíveis** | Conteúdo integral das sessões psicológicas (demanda, evolução, procedimentos, encaminhamentos, adendos), número de sessão. |
| **Bases legais propostas (Controladora)** | **Art. 11, II, *f*** (tutela da saúde) e **Art. 11, II, *a*** (cumprimento de obrigação regulatória — Resoluções CFP nº 01/2009 e nº 06/2019). |
| **Compartilhamento / Terceiros** | **Nenhum.** Acesso tecnicamente bloqueado para `ADMIN`, `DOCTOR` e `SECRETARY`, bem como para outros psicólogos que não o titular do registro. Excluído automaticamente de exportações médicas em PDF/JSON e de rascunhos locais no navegador (verificado por teste automatizado `psychology/isolation.test.ts`). |
| **Retenção** | Mínimo regulatório de **5 anos** (Res. CFP nº 01/2009, art. 4º, § 1º); **padrão da plataforma: 20 anos** (alinhado ao prontuário geral da clínica, salvo instrução distinta da Controladora/psicólogo após 5 anos). |
| **Medidas de segurança** | Tabela e rotas físicas/lógicas dedicadas; **RLS forçada dupla** (`clinic_id` **e** `psychologist_id`); **criptografia em nível de aplicação AES-256-GCM** (`src/lib/psychology/crypto.ts`) com chave `PSYCHOLOGY_ENCRYPTION_KEY` mantida fora do banco; imutabilidade pós-assinatura por trigger + SHA-256; MFA TOTP obrigatório; auditoria atômica de leituras, escritas e tentativas negadas. |

---

### OP-05 — Emissão de Documentos Clínicos (PDFs), Compartilhamento Seguro (`/documento`), Verificação Pública e TCLEs (`/termo`)

| Campo | Detalhamento |
| :-- | :-- |
| **Finalidade** | Emissão imutável de receitas (simples, antimicrobianos e controle especial), atestados, encaminhamentos, pedidos de exames, laudos de ultrassom, planos de ação de anafilaxia e declarações psicológicas; compartilhamento seguro com o paciente por link temporário; verificação pública de autenticidade por código; coleta de assinatura eletrônica simples em Termos de Consentimento Livre e Esclarecido (TCLE). |
| **Tabelas envolvidas** | `clinical_documents`, `clinical_document_files`, `document_issuance_requests`, `document_share_links`, `consent_terms` + volume `clinica_chang_documents`. |
| **Categorias de titulares** | Pacientes, responsáveis legais (assinatura de TCLE) e profissionais emissores. |
| **Dados pessoais comuns** | Nome do paciente/assinante, CPF, IP do assinante do TCLE (`signer_ip`), código de verificação (`<PREFIXO>-XXXX-XXXX-XXXX`), assinatura desenhada (`signature_data_url`). |
| **Dados pessoais sensíveis** | Prescrições medicamentosas, dias de afastamento e CID-10 (quando autorizado pelo paciente no atestado — Res. CFM nº 1.658/2002), exames solicitados, laudos e imagens de ultrassom, alergias no plano de anafilaxia, texto do procedimento no TCLE. |
| **Bases legais propostas (Controladora)** | **Art. 11, II, *f*** (tutela da saúde) e **Art. 11, II, *a*** (obrigações CFM / ANVISA Portaria 344 / CFM 1.658/2002); TCLE constitui consentimento ético-médico para o procedimento e prova de exercício regular de direitos (**Art. 11, II, *d***). |
| **Compartilhamento / Terceiros** | Entrega direta ao paciente (impresso ou link enviado manualmente pela clínica via WhatsApp). Verificação pública expõe apenas metadados mínimos de autenticidade para quem possuir o código completo. |
| **Retenção** | Documentos emitidos (`clinical_documents`, `clinical_document_files`) e TCLEs assinados: **mínimo de 20 anos** junto ao prontuário. Validade funcional dos links: 24 h (TCLE) e 72 h padrão / máx. 30 dias (documentos). Registros de acesso a links: mínimo de 6 meses (Marco Civil, art. 15). |
| **Medidas de segurança** | Armazenamento de escrita única (`putImmutable`), `clinical_document_files` *append-only*, recálculo de SHA-256 em cada download (falha fecha em HTTP 500 + auditoria `DOCUMENT_PDF_INTEGRITY_FAILED`), tokens de 256 bits guardados como SHA-256, desafio dos 4 últimos dígitos do CPF (limite de 5 tentativas), rate limit por token, auditoria completa. |

---

### OP-06 — Gestão de Direitos dos Titulares (LGPD Arts. 18 e 19) e Publicação de Privacidade

| Campo | Detalhamento |
| :-- | :-- |
| **Finalidade** | Registro e controle de solicitações de titulares de dados (confirmação, acesso, correção, portabilidade, eliminação, revogação de consentimento, informação de compartilhamento), controle do prazo legal de 15 dias (art. 19, II), emissão da Declaração Completa administrativa em PDF, exportação integral do prontuário médico (PDF e JSON estruturado `schemaVersion: "1.0"`) e divulgação do Aviso de Privacidade por clínica (`/privacidade/[clinicSlug]`). |
| **Tabelas envolvidas** | `data_subject_requests`, `patient_privacy_records`, `clinics` (`dpo_name`, `dpo_email`, `dpo_phone`), além de leitura sob escopo para exportações. |
| **Categorias de titulares** | Pacientes e responsáveis legais solicitantes; administradores da clínica que tramitam os pedidos; Encarregado (DPO) da clínica. |
| **Dados pessoais comuns** | Dados de identificação da solicitação, método e data de verificação de identidade, resumo administrativo do pedido e da resposta, dados de contato do Encarregado da clínica. |
| **Dados pessoais sensíveis** | Apenas quando o titular solicita cópia/portabilidade do prontuário médico (exportação restrita exclusivamente a `DOCTOR` com CRM ativo, excluindo psicologia). A Declaração Completa administrativa (`ADMIN`/`DOCTOR`) não contém texto clínico nem psicológico. |
| **Bases legais propostas (Controladora)** | **Art. 7º, II** e **Art. 11, II, *a*** (cumprimento de obrigação legal — arts. 18 e 19 da LGPD). |
| **Compartilhamento / Terceiros** | Entrega exclusiva ao titular (ou representante legal com identidade verificada) pela clínica. Página `/privacidade/[clinicSlug]` é pública apenas para transparência institucional (sem dados de pacientes). |
| **Retenção** | **Mínimo de 5 anos** após atendimento ou enquanto vigente o prontuário (prova de cumprimento legal). Trigger bloqueia `DELETE` e `TRUNCATE` em `data_subject_requests`. |
| **Medidas de segurança** | Bandeja `/admin/privacidade` restrita a `ADMIN` (`privacy_requests`); banco exige verificação de identidade e resumo de resposta antes de encerrar (`FULFILLED`/`DENIED`); exportação JSON/PDF de prontuário restrita a `DOCTOR` com CRM ativo e sem psicologia; auditoria sem PII. |

---

### OP-07 — Contas de Usuários, Autenticação, MFA, Termos de Uso e Trilha de Auditoria

| Campo | Detalhamento |
| :-- | :-- |
| **Finalidade** | Controle de acesso individualizado dos colaboradores e profissionais das clínicas, autenticação segura com verificação em duas etapas (TOTP), registro de aceitação dos Termos de Uso da Plataforma, proteção contra força bruta e rastreabilidade imutável de acessos e operações (`audit_logs`). |
| **Tabelas envolvidas** | `users`, `user_roles`, `professionals`, `professional_specialties`, `clinic_invitations`, `sessions`, `user_mfa_recovery_codes`, `user_remembered_devices`, `user_terms_acceptances`, `product_tour_progress`, `rate_limit_counters`, `audit_logs`. |
| **Categorias de titulares** | Profissionais de saúde (`DOCTOR`, `PSYCHOLOGIST`), secretárias (`SECRETARY`) e administradores (`ADMIN`) das clínicas; operadores técnicos da plataforma (ações `PLATFORM_*`). |
| **Dados pessoais comuns** | Nome completo, e-mail, telefone, registro profissional (CRM/CRP/outros, UF, RQE, CBO, CNS profissional), título de assinatura, hash Argon2id da senha, segredo TOTP cifrado, hashes de códigos de recuperação e dispositivos lembrados (rótulo navegador/SO, sem IP), sessões (IP, User-Agent), aceitação dos Termos de Uso (versão, data, IP, User-Agent), trilha de auditoria (`actor_id`, `actor_role`, `action`, `resource_type`, `resource_id`, `patient_id`, `ip_address`, `user_agent`, `metadata` técnico sem PHI). |
| **Dados pessoais sensíveis** | Nenhum dado clínico direto (por regra de arquitetura, é proibido gravar texto clínico em `audit_logs.metadata` ou logs técnicos da aplicação). |
| **Bases legais propostas** | **Art. 7º, V** (execução do contrato de prestação de serviços / relação de trabalho com a clínica), **Art. 7º, II** e **Art. 11, II, *a*** (obrigação legal/regulatória de rastreabilidade do prontuário e segurança — LGPD art. 37 e 46; CFM), **Art. 7º, IX** (legítimo interesse na prevenção à fraude e segurança da informação). |
| **Compartilhamento / Terceiros** | Nenhum fora dos suboperadores de infraestrutura (Anexo III do DPA). Cada clínica visualiza apenas os eventos de auditoria com seu `clinic_id` (nunca eventos de outra clínica nem eventos globais de plataforma com `clinic_id IS NULL`). |
| **Retenção** | `audit_logs`: mínimo de **5 anos** (eventos gerais/incidentes) e acompanhamento do ciclo do prontuário (**20 anos**) para eventos vinculados a pacientes. `user_terms_acceptances`: append-only durante a relação + mínimo de **5 anos**. Contas inativas mantidas para integridade referencial do prontuário. Ver [Política de Retenção](./politica-de-retencao-e-descarte.md). |
| **Medidas de segurança** | Argon2id; MFA TOTP obrigatório para `ADMIN`, `DOCTOR` e `PSYCHOLOGIST` (segredo cifrado com AES-256-GCM / `MFA_ENCRYPTION_KEY`); bloqueio de tela em 15/30 min e expiração de sessão em 12 h; `user_terms_acceptances` e `audit_logs` *append-only* com triggers e `REVOKE UPDATE, DELETE`; `rate_limit_counters` armazena apenas hash SHA-256 (sem IP em claro); regra ESLint `no-console: "error"` impedindo vazamento de PII em logs. |

---

### OP-08 — Módulo Financeiro / Caixa Opcional (`/financeiro`)

| Campo | Detalhamento |
| :-- | :-- |
| **Finalidade** | Registro opcional de tabela de preços da clínica, recebimento de pagamentos de consultas/exames e emissão de recibos numerados por clínica (`REC-AAAAMMDD-XXXX`). |
| **Tabelas envolvidas** | `payments`, `service_prices`. |
| **Categorias de titulares** | Pacientes pagantes e usuários que registram o recebimento. |
| **Dados pessoais comuns** | Vínculo com paciente (`patient_id`), nome do serviço, valor (`amount_cents`), forma de pagamento (`payment_method`), número do recibo, data/hora do pagamento, motivo de cancelamento (se houver). |
| **Dados pessoais sensíveis** | Indireto, na medida em que o nome do serviço/consulta revela vínculo com atendimento de saúde. |
| **Bases legais propostas (Controladora)** | **Art. 7º, V** (execução do contrato de prestação de serviços) e **Art. 7º, II** (cumprimento de obrigação legal/fiscal e tributária). |
| **Compartilhamento / Terceiros** | Nenhum gateway de pagamento externo integrado na versão atual (registro interno de caixa pela clínica). |
| **Retenção** | **Mínimo de 5 anos** contados do exercício seguinte (CTN, arts. 173 e 174; legislação fiscal — confirmar com contador/advogado). |
| **Medidas de segurança** | RLS forçada (`tenant_isolation`), chave de idempotência por clínica, controle de acesso por perfil (`ADMIN`/`SECRETARY`), auditoria de registros e cancelamentos. |

---

### OP-09 — Cópias de Segurança (Backups Locais e Réplica Externa) e Manutenção de Arquivos Órfãos

| Campo | Detalhamento |
| :-- | :-- |
| **Finalidade** | Continuidade assistencial, recuperação ante desastres e preservação de longo prazo dos prontuários e documentos emitidos, bem como detecção/limpeza controlada de arquivos órfãos não referenciados no armazenamento. |
| **Fontes / Volumes envolvidos** | `clinica_chang_pgdata` (`pg_dump`), `clinica_chang_attachments`, `clinica_chang_documents`, `clinica_chang_backups` (local), `clinica_chang_backup_status` (`status.json` sem PHI) e bucket externo no **Cloudflare R2** (`BACKUP_REMOTE`). |
| **Categorias de titulares e dados** | Conjunto integral dos dados das operações OP-01 a OP-08 (com `psychology_records` e `mfa_secret_enc` já cifrados dentro do dump do banco). |
| **Bases legais propostas** | **Art. 11, II, *a*** e ***f*** + **Art. 46** da LGPD (segurança, integridade e disponibilidade do prontuário legalmente obrigatório). |
| **Transferência internacional** | **Sim (na réplica externa atual):** Cloudflare R2 não possui região no Brasil (decisão registrada em 13/12/2026 em `00-nota-para-alejandro.md`). Cada arquivo (`.dump` e `.tar.gz`) é **criptografado localmente com GPG (AES-256)** antes de sair do servidor, sem entregar a chave à Cloudflare. **[PENDENTE: validação jurídica do mecanismo do Art. 33 / Resolução CD/ANPD nº 19/2024 ou migração do destino `rclone` para bucket S3 em São Paulo]**. |
| **Retenção** | Cópias locais: **30 dias** (rotação automática em `docker/backup.sh`). Réplica externa (R2): conforme configuração de versionamento/ciclo de vida do bucket (alvo de 20 anos). |
| **Medidas de segurança** | Criptografia GPG AES-256 antes do envio externo (`BACKUP_PASSPHRASE` fora do código); `umask 077` no container `backup`; monitoramento em `/api/health` e `/admin`; runbook de restauração testado (`docs/13`); reconciliação diária de órfãos em modo somente-relatório por padrão (`RECONCILE_ORPHANS_APPLY=false`). **Ponto de atenção aberto:** cópias locais no volume `clinica_chang_backups` ainda não são criptografadas em disco (Ticket 8). |

---

## 4. Suboperadores e serviços externos (visão consolidada)

| Fornecedor | Classificação | Finalidade e dados tratados | Localização | Situação em 28/12/2026 |
| :-- | :-- | :-- | :-- | :-- |
| **Hostinger** (`[ENTIDADE DA FATURA]`) | **Suboperador** | Hospedagem do VPS KVM 1 (`srv1936221.hstgr.cloud`) onde rodam `app`, `db`, volumes locais e `backup` | **[CONFIRMAR NO HPANEL: São Paulo/BR ou exterior]** | Ativo |
| **Cloudflare, Inc. (Cloudflare R2)** | **Suboperador** | Armazenamento off-site das cópias de segurança criptografadas (GPG/AES-256), sem acesso à chave | Fora do Brasil **[confirmar região]** | **Ativo** (desde 13/12/2026; mecanismo Art. 33 pendente de validação OAB ou migração para bucket no Brasil) |
| **ViaCEP** | **Não é suboperador** (consulta anônima) | Consulta server-side de logradouro/município enviando apenas o número do CEP (8 dígitos), sem nome ou CPF | Brasil | Ativo |
| **WhatsApp (Meta)** | **Não é suboperador do CuraDesk** | Sem integração de API; o CuraDesk apenas abre `wa.me` no dispositivo da própria clínica, que é controladora/responsável pelo envio | — | Uso manual pela clínica |
| **Navegador do usuário (Web Speech API)** | **Opcional sob responsabilidade da clínica** | Ditado por voz (`clinics.voice_dictation_enabled`), **desativado por padrão**; áudio não passa pelos servidores CuraDesk | Depende do navegador escolhido pela clínica | Desativado por padrão |
| **Serviços de IA de terceiros** | **Não utilizados** | Nenhum modelo ou API de IA está integrado ao código ou às dependências da plataforma | — | Inexistente |

---

## 5. Governança e atualização deste registro

- Este ROPA deve ser revisado **semestralmente** ou **antes da entrada em produção** de qualquer nova tabela com dados pessoais, novo suboperador, nova transferência internacional, integração externa (ex.: ICP-Brasil, WhatsApp Business API, laboratórios) ou recurso de IA.
- Alterações aprovadas devem ser refletidas sincronamente no [DPA](./contrato-de-operador-dpa.md), no [Aviso de Privacidade](./aviso-de-privacidade-paciente.md), no [RIPD](./ripd-curadesk.md) e na [Política de Retenção e Descarte](./politica-de-retencao-e-descarte.md).

---

_Aprovação pendente: [ENCARREGADO CURADESK] · [REPRESENTANTE LEGAL CURADESK] · [REVISÃO OAB] · Data: [DATA]_
