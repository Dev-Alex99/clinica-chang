# Política de Retenção, Arquivamento e Descarte de Dados e Registros de Auditoria — CuraDesk

> **MINUTA PARA REVISÃO JURÍDICA — NÃO É ACONSELHAMENTO JURÍDICO.**
> Rascunho técnico-jurídico redigido a partir do esquema real do banco de dados, dos controles de imutabilidade e das rotinas efetivamente existentes no CuraDesk em 28/12/2026. Deve ser revisado por advogado(a) inscrito(a) na OAB e por contador(a) (para prazos fiscais) antes da aprovação definitiva. Os trechos entre colchetes (`[...]`) representam prazos ou decisões pendentes de validação.

**Versão:** [0.1 — minuta] · **Vigência a partir de:** [DATA] · **Abrangência:** Plataforma CuraDesk (Operador) e diretrizes de referência para as Clínicas (Controladoras)

---

## 1. Objetivo e fundamentos legais

1.1. Esta política define **por quanto tempo** cada categoria de dado pessoal, documento clínico, registro de auditoria, log de acesso e cópia de segurança deve ser mantido na plataforma **CuraDesk**, qual a **base legal ou regulatória** de guarda, como ocorre o **descarte seguro** ao término do prazo e **quais controles já estão automatizados no código versus quais ainda dependem de implementação ou execução manual**.

1.2. **Princípios aplicáveis (LGPD, arts. 15 e 16):**

- Os dados pessoais devem ser eliminados após o término de seu tratamento (alcance da finalidade, fim do período, comunicação do titular ou determinação da ANPD — art. 15).
- **Exceção obrigatória na área da saúde (art. 16, I):** é autorizada e obrigatória a conservação de dados para **cumprimento de obrigação legal ou regulatória** pelo controlador (como a guarda do prontuário eletrônico por no mínimo 20 anos), bem como para o **exercício regular de direitos** em processo judicial, administrativo ou arbitral.
- **Imutabilidade clínica:** prontuários assinados, adendos, documentos emitidos e registros de auditoria **nunca** são editados nem apagados durante o período legal de guarda.

---

## 2. Matriz consolidada de retenção e descarte

| Categoria de dados | Tabelas / Volumes reais no CuraDesk | Prazo de retenção proposto | Base legal / regulatória | Situação técnica atual (28/12/2026) |
| :-- | :-- | :-- | :-- | :-- |
| **1. Prontuário médico e documentos clínicos** | `clinical_records`, `clinical_record_addendums`, `observations`, `encounter_triages`, `encounters`, `appointments`, `patient_allergies`, `patient_allergy_reports`, `patient_conditions`, `patient_medications`, `exam_orders`, `immunotherapy_courses`, `immunotherapy_doses`, `immunotherapy_dose_reactions`, `internal_referrals`, `clinical_documents`, `clinical_document_files`, `attachments`, `clinical_record_images`, `consent_terms` (assinados), `chart_access_grants`, volumes `clinica_chang_attachments` e `clinica_chang_documents` | **Mínimo de 20 (vinte) anos** contados a partir do último registro do paciente *(ver nota CFM abaixo sobre guarda permanente)* | Lei nº 13.787/2018, art. 6º (e § 5º); Resolução CFM nº 1.821/2007, arts. 7º e 8º; LGPD, art. 16, I | **Imutabilidade e bloqueio de exclusão já aplicados** (triggers + `REVOKE DELETE`). **Sem rotina automática de expurgo pós-20 anos.** |
| **2. Cadastro do paciente vinculado a prontuário** | `patients` | Enquanto existir prontuário em guarda (**mínimo de 20 anos** do último registro). Pacientes cadastrados sem nenhum atendimento ou prontuário podem ser eliminados/anonimizados a pedido do titular ou após **[PRAZO — ex.: 2 anos sem atendimento]** | Lei nº 13.787/2018; LGPD, art. 15 e art. 16, I | **Bloqueio de `DELETE` já aplicado** por trigger quando houver registro clínico/psicológico/documento associado. **Sem rotina automática de limpeza de cadastros sem atendimento.** |
| **3. Prontuário psicológico (CRP)** | `psychology_records`, `psychology_record_addendums` | **Padrão da plataforma: 20 (vinte) anos** contados do último registro (**mínimo regulatório obrigatório: 5 anos**). Após 5 anos, eventual descarte exige instrução formal do(a) psicólogo(a)/Controladora | Resolução CFP nº 01/2009, art. 4º, § 1º (mínimo 5 anos); LGPD, art. 16, I | **Imutabilidade, RLS dupla e criptografia AES-256-GCM aplicados.** **Sem rotina automática de expurgo.** |
| **4. Trilha de auditoria (`audit_logs`)** | `audit_logs` (eventos de clínica com `clinic_id` e eventos de plataforma com `clinic_id IS NULL`) | **Duas faixas propostas [VALIDAR COM OAB]:** (a) eventos vinculados a `patient_id` ou prontuário/documentos: **mesmo prazo do prontuário (mínimo 20 anos)** como prova de integridade e rastreabilidade; (b) eventos gerais de plataforma/autenticação sem prontuário associado: **mínimo de 5 (cinco) anos** (alinhado ao registro de incidentes da Res. CD/ANPD nº 15/2024 e prazos prescricionais de referência) | LGPD, arts. 37, 46 e 48; Resolução CD/ANPD nº 15/2024, art. 10; CFM Res. nº 1.821/2007 | **Imutabilidade *append-only* já aplicada** (triggers `BEFORE UPDATE OR DELETE`, `BEFORE TRUNCATE` e `REVOKE`). **Sem particionamento ativo em PostgreSQL e sem job automático de arquivamento/expurgo** (tabela única atualmente). |
| **5. Registros de acesso a links públicos e tokens temporários** | `document_share_links`, `patient_onboarding_links`, `consent_terms` (pendentes/expirados não assinados), IPs registrados em `audit_logs` | **Validade funcional (já aplicada):** pré-cadastro 24 h (máx. 7 dias); TCLE 24 h; documentos 72 h padrão (máx. 30 dias). **Retenção dos registros de acesso:** **mínimo de 6 (seis) meses** [proposta: 6 a 12 meses para links expirados não utilizados; links vinculados a `patient_privacy_records`, `patient_allergy_reports` ou TCLE assinado acompanham o prontuário] | Marco Civil da Internet (Lei nº 12.965/2014), art. 15 (6 meses para registros de acesso a aplicações) **[CONFIRMAR APLICABILIDADE COM OAB]**; LGPD, art. 16, I | **Expiração funcional já aplicada** na leitura/uso. **Sem job automático de expurgo** de linhas expiradas em `document_share_links`, `patient_onboarding_links` ou `consent_terms` não assinados. |
| **6. Registros de conformidade LGPD** | `patient_privacy_records`, `data_subject_requests`, `user_terms_acceptances` | **Enquanto vigente o prontuário ou a conta + mínimo de 5 (cinco) anos** após o encerramento do tratamento ou conclusão da solicitação (prova do cumprimento da LGPD e defesa administrativa/judicial) | LGPD, art. 8º, § 2º, art. 16, I, arts. 18 e 19; Código Civil / CDC **[CONFIRMAR COM OAB]** | **Bloqueio de `DELETE` e `TRUNCATE` já aplicado** por trigger e `REVOKE`. **Sem job automático de expurgo.** |
| **7. Dados financeiros e recibos (módulo opcional `/financeiro`)** | `payments`, `service_prices` | **Mínimo de 5 (cinco) anos** contados do primeiro dia do exercício seguinte ao do recebimento/emissão do recibo | Código Tributário Nacional (Lei nº 5.172/1966), arts. 173 e 174; legislação fiscal/contábil **[CONFIRMAR COM CONTADOR/OAB]** | **Sem job automático de expurgo.** |
| **8. Contas de usuários, profissionais e credenciais** | `users`, `user_roles`, `professionals`, `professional_specialties`, `clinical_templates`, `product_tour_progress` | Contas ativas durante o vínculo com a clínica. Após desligamento, a conta é **desativada (`is_active = false`)**, mantendo identificação mínima necessária para **integridade referencial** dos prontuários, documentos e auditoria assinados pelo profissional (prazo do prontuário) | CFM (autoria do prontuário); LGPD, art. 16, I | **Desativação sem exclusão já aplicada** (usuário sem vínculos clínicos pode ser excluído por `ADMIN`; com histórico, exclusão é bloqueada). |
| **9. Sessões, dispositivos lembrados, convites, TVs e rate limits** | `sessions`, `user_remembered_devices`, `clinic_invitations`, `tv_pairing_requests`, `tv_display_devices`, `rate_limit_counters` | `sessions`: expiração funcional em **12 h** (retenção de histórico de acesso: **[6 meses — Marco Civil art. 15]**); `user_remembered_devices`: **30 dias** absolutos; `clinic_invitations`: **72 h**; `tv_pairing_requests`: expiração curta / apagado ao parear; `rate_limit_counters`: janela de limite + margem técnica (sem IP em claro, apenas SHA-256) | Marco Civil da Internet, art. 15; LGPD, art. 6º, III (minimização) e art. 46 | **Parcialmente automatizado:** `rate_limit_counters` (poda inline), `tv_pairing_requests` (limpeza no serviço) e `user_remembered_devices` (trigger na troca de senha/e-mail/MFA/desativação). **Sem cron periódico de limpeza** para `sessions` expiradas, `clinic_invitations` expirados ou `user_remembered_devices` apenas vencidos. |
| **10. Rascunhos locais no navegador (somente prontuário médico)** | `IndexedDB` do navegador (nunca usado em psicologia) | **Máximo de 24 (vinte e quatro) horas**, ou eliminação imediata ao salvar no servidor, assinar, descartar ou sair (`Sair`) | LGPD, art. 6º, III e art. 46 | **Totalmente automatizado** (`local-draft-vault.ts`: varredura horária > 24 h + `wipeLocalDrafts()` no logout). |
| **11. Registro interno de incidentes de segurança** | Repositório documental interno do Encarregado (fora da base pública) | **Mínimo de 5 (cinco) anos** contados da data do registro (inclusive incidentes não comunicados à ANPD) | Resolução CD/ANPD nº 15/2024, art. 10 **[CONFIRMAR COM OAB]**; DPA, cláusula 7.4 | **Controle documental manual** pelo Encarregado (Modelo D do [Plano de Incidentes](./plano-de-resposta-a-incidentes.md)). |
| **12. Cópias de segurança (Backups) e objetos órfãos** | Volume local `clinica_chang_backups` + bucket externo **Cloudflare R2** (`BACKUP_REMOTE`) + arquivos órfãos em `clinica_chang_documents`/`attachments` | **Local:** **30 dias** (`BACKUP_RETENTION_DAYS=30`). **Externo (R2):** política de ciclo de vida / versionamento do bucket (alvo de longo prazo / **20 anos** — *ver seção 4 sobre rescisão de clínica*). **Objetos órfãos:** > 60 minutos sem referência em banco | Lei nº 13.787/2018; LGPD, art. 46; DPA, cláusula 10 | **Local (30 dias): automatizado** em `docker/backup.sh`. **Externo (R2):** gerido no bucket, sem poda pelo `backup.sh`. **Órfãos:** reconciliação diária automática em modo relatório (`RECONCILE_ORPHANS_APPLY=false`), exclusão apenas se ativado (`true`). |

> **Nota jurídica importante sobre o prazo de 20 anos vs. guarda permanente (CFM):** o art. 6º da **Lei nº 13.787/2018** autoriza a eliminação do prontuário após **20 (vinte) anos** contados do último registro (incluindo prontuários nascidos eletrônicos, § 5º), facultando a devolução ao paciente; contudo, o art. 7º da **Resolução CFM nº 1.821/2007** refere-se à **guarda permanente** de prontuários eletrônicos. Por cautela, o CuraDesk adota **"no mínimo 20 anos"** e **não realiza exclusão automática** de prontuários. **[O(A) ADVOGADO(A) DEVE CONFIRMAR A INTERPRETAÇÃO ADOTADA PELA CLÍNICA.]**

---

## 3. Transparência técnica — O que já está automatizado vs. o que NÃO está automatizado

Para evitar qualquer divergência entre esta política e o código em produção (28/12/2026):

### Já automatizado / imposto tecnicamente no código

1. **Bloqueio de exclusão e imutabilidade:** triggers PostgreSQL + `REVOKE UPDATE, DELETE` garantem que prontuários assinados, adendos, `clinical_document_files`, `audit_logs`, `observations`, `patient_privacy_records`, `data_subject_requests`, `user_terms_acceptances`, `chart_access_grants`, `immunotherapy_doses`, `immunotherapy_dose_reactions`, `patient_allergy_reports` e `patients` com prontuário não possam ser apagados pela aplicação.
2. **Rotação de backups locais (30 dias):** executada automaticamente após cada cópia bem-sucedida em `docker/backup.sh` (`find "$BACKUP_DIR" -type f -mtime "+$BACKUP_RETENTION_DAYS" -delete`).
3. **Expiração e limpeza de rascunhos locais no navegador:** varredura horária (TTL 24 h) e exclusão total de dados e chaves no logout.
4. **Limpeza de `rate_limit_counters` e `tv_pairing_requests`:** poda inline no banco e remoção após pareamento.
5. **Remoção de `user_remembered_devices` em eventos de segurança:** trigger em `users` apaga dispositivos na troca de senha, troca de e-mail, alteração/reset de MFA ou desativação da conta.
6. **Reconciliação diária de objetos órfãos:** executada pelo container `backup` logo após o backup diário (por padrão em modo somente-relatório `RECONCILE_ORPHANS_APPLY=false`; exclusão automática somente se configurado explicitamente como `true`).

### Ainda NÃO automatizado no código (backlog operacional/engenharia)

1. **Particionamento e arquivamento frio / expurgo de `audit_logs`:** `audit_logs` ainda é uma tabela única sem job de expurgo ou arquivamento frio. Para o volume inicial do piloto isso é tecnicamente confortável, mas exigirá estratégia de particionamento anual e arquivamento antes de escalar para dezenas de clínicas ou após 5 anos.
2. **Expurgo periódico de linhas expiradas de `sessions`, `document_share_links`, `patient_onboarding_links`, `consent_terms` não assinados, `clinic_invitations` e `user_remembered_devices` vencidos:** hoje a expiração impede o uso, mas as linhas antigas permanecem na tabela. Recomenda-se implementar uma rotina agendada que respeite o piso mínimo de 6 meses (Marco Civil, art. 15) para `sessions` e links públicos antes de descartar.
3. **Exportação completa e eliminação verificável de uma clínica (DPA, cláusula 10):** ainda não há CLI automatizada (**Ticket 7**).
4. **Criptografia de cópias locais e separação de backups por clínica:** pendente de definição e implementação (**Ticket 8**).
5. **Rotina de descarte ou entrega de prontuários após 20 anos:** não implementada (o sistema ainda está em fase inicial; deverá exigir deliberação formal da Controladora e log auditável de descarte).

---

## 4. Descarte seguro e encerramento de contrato com uma clínica (DPA, cláusula 10)

Quando uma clínica encerrar seu contrato com o CuraDesk, aplica-se o fluxo abaixo (dependente da implementação do **Ticket 7**):

1. **Período de somente leitura (`[90] dias`):** acesso mantido para conferência pela clínica (ou suspensão imediata via `clinic-admin suspend`, se solicitado).
2. **Devolução/exportação completa (até `[30] dias` do pedido):** entrega de banco de dados em formato aberto, PDFs de documentos emitidos, anexos, TCLEs assinados e trilha de auditoria da clínica; os **registros de psicologia** são entregues **decifrados somente ao(à) psicólogo(a) titular** ou cifrados com entrega de chave em canal segregado, conforme instrução formal da Controladora.
3. **Eliminação verificável em produção (até `[30] dias` após confirmação de recebimento):** exclusão controlada dos dados daquela clínica (`clinic_id`) nas tabelas de banco (sob papel proprietário/procedimento formal auditado) e remoção dos prefixos `clinics/{clinic_id}/` nos volumes `clinica_chang_attachments` e `clinica_chang_documents`.
4. **Expiração nas cópias de segurança:**
   - **Cópias locais:** expiram automaticamente em até **30 dias**.
   - **Cópias externas (R2/S3) — ponto pendente de decisão:** enquanto o backup externo contiver um único `pg_dump` compartilhado de todas as clínicas com retenção de 20 anos no bucket, **não é possível** apagar isoladamente os dados de uma clínica rescindida dentro das cópias históricas já gravadas. Antes de operar múltiplas clínicas em produção comercial, será necessário decidir (com o advogado OAB e engenharia) entre: (a) gerar dumps/prefixos separados por clínica no bucket externo; ou (b) estipular no DPA (cláusula 10.2, *c*) prazo máximo de ciclo de expiração de backups com garantia de indisponibilidade/criptografia até o vencimento.
5. **Emissão da Declaração de Eliminação:** documento formal entregue à Controladora indicando escopo eliminado, data e eventuais dados conservados por obrigação legal do Operador (LGPD, art. 16).

---

## 5. Revisão periódica

Esta política será revisada **anualmente** ou sempre que houver alteração na legislação sanitária/LGPD, mudança na arquitetura de backups/armazenamento ou implantação de novas rotinas automatizadas de expurgo.

---

_Aprovação pendente: [ENCARREGADO CURADESK] · [REPRESENTANTE LEGAL CURADESK] · [REVISÃO OAB] · [REVISÃO CONTÁBIL] · Data: [DATA]_
