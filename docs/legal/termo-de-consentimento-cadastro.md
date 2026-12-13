# Ciência do Aviso de Privacidade e Consentimentos Opcionais — Cadastro do Paciente

> **MINUTA PARA REVISÃO JURÍDICA — NÃO É ACONSELHAMENTO JURÍDICO.**
> Rascunho técnico a ser revisado por advogado(a) antes do uso. Os trechos entre colchetes (`[...]`) devem ser preenchidos pela clínica.

**Por que este texto não é um "consentimento para tudo".** O tratamento dos dados de cadastro e de saúde necessários ao atendimento **não** depende de consentimento: ele se apoia na tutela da saúde (LGPD, art. 11, II, *f*) e no cumprimento de obrigação legal (art. 11, II, *a*), como explica o Aviso de Privacidade. Pedir "consentimento" para isso seria enganoso, porque o paciente não poderia revogá-lo e mandar apagar o prontuário que a lei obriga a guardar por 20 anos. Por isso o texto se divide em:

- **Parte A — Ciência** (obrigatória para enviar o cadastro): o paciente declara que recebeu e leu o Aviso de Privacidade. Não é consentimento.
- **Parte B — Consentimentos opcionais** (cada um em caixa própria, desmarcada por padrão): só para usos que não fazem parte do atendimento. Recusar não impede o atendimento.

---

## Texto para o formulário de pré-cadastro (`/cadastro`) e para a ficha da recepção

### Parte A — Ciência (obrigatória)

> ☐ **Li e entendi o [Aviso de Privacidade](LINK-DO-AVISO)** da **[NOME DA CLÍNICA]**. Sei que meus dados pessoais e de saúde serão tratados para o meu atendimento, conforme a Lei Geral de Proteção de Dados (Lei nº 13.709/2018), e que o prontuário é guardado pelo prazo exigido em lei.

_Texto de apoio abaixo da caixa (menor):_ Os dados necessários ao seu atendimento são tratados para a proteção da sua saúde e para cumprir obrigações legais, sem depender de consentimento. Dúvidas ou pedidos sobre seus dados: [E-MAIL DO ENCARREGADO] ou na recepção.

### Parte B — Consentimentos opcionais

> _Estas autorizações são opcionais. Se você não marcar, seu atendimento acontece normalmente. Você pode mudar de ideia a qualquer momento, na recepção ou pelo e-mail [E-MAIL DO ENCARREGADO]._

> ☐ **Lembretes e avisos.** Autorizo a **[NOME DA CLÍNICA]** a me enviar lembretes de consulta, confirmações de agendamento e avisos de documentos disponíveis pelo **WhatsApp** e/ou **e-mail** informados neste cadastro. **[ATIVAR SOMENTE QUANDO HOUVER ENVIO AUTOMÁTICO — ver nota para a clínica.]**

> ☐ **Uso de imagem.** Autorizo a **[NOME DA CLÍNICA]** a usar fotografias ou vídeos em que eu possa ser identificado(a) para **[FINALIDADE: divulgação institucional / ensino / publicação científica]**, sem remuneração, pelo prazo de **[PRAZO]**. **[RECOMENDA-SE TERMO PRÓPRIO, SEPARADO DO CADASTRO, NO MOMENTO DO USO.]**

### Paciente menor de 18 anos

> Declaro ser **[pai / mãe / responsável legal]** do(a) paciente e que as declarações e autorizações acima são feitas em nome dele(a), no seu melhor interesse (LGPD, art. 14).
>
> Nome do responsável: \_\_\_\_\_\_\_\_\_\_ · CPF: \_\_\_\_\_\_\_\_\_\_ · Parentesco: \_\_\_\_\_\_\_\_\_\_

### Registro (a ser gravado pelo sistema, não exibido ao paciente)

Para cada item marcado: versão do texto aceito, data e hora, canal (link de pré-cadastro / recepção), quem marcou (paciente, responsável ou funcionário da recepção em nome do paciente) e endereço IP quando for pelo link. A revogação é registrada da mesma forma, sem apagar o histórico (LGPD, art. 8º, §§ 2º e 5º).

---

## Versão para a recepção (cadastro presencial, sem link)

Quando a secretária cadastra o paciente no balcão, ela deve:

1. entregar ou mostrar o Aviso de Privacidade (impresso no balcão ou QR Code para [ENDEREÇO DO AVISO]);
2. ler em voz alta, se necessário: _"Seus dados são usados para o seu atendimento e guardados como manda a lei. Este é o nosso aviso de privacidade. O(a) senhor(a) autoriza também receber lembretes pelo WhatsApp? É opcional."_;
3. marcar no sistema a ciência e a resposta de cada consentimento opcional, indicando que foi registrado pela recepção.

---

## Nota para a clínica (não exibir ao paciente)

- **Texto que existe hoje no sistema** (a substituir): _"Autorizo o tratamento dos meus dados pessoais e de saúde pela [clínica] exclusivamente para fins de cadastro, agendamento e assistência clínica, em conformidade com a LGPD."_ Essa caixa é obrigatória para enviar o pré-cadastro. Ela apresenta como consentimento algo que não depende de consentimento, condiciona o atendimento a ela e não é guardada no banco de dados (o sistema apenas exige que esteja marcada). Ver a nota para o CuraDesk (`00-nota-para-alejandro.md`).
- **Envio manual de links pelo WhatsApp** (pré-cadastro, termo, documento), feito pela recepção a partir do telefone informado e a pedido do atendimento, é comunicação necessária ao próprio atendimento e não exige a caixa de "Lembretes" — mas o advogado deve confirmar. A caixa de "Lembretes" passa a ser necessária quando houver mensagens automáticas ou de relacionamento.
- **CID-10 no atestado:** já tem autorização própria no momento da emissão (Resolução CFM nº 1.658/2002); não repetir aqui.
- **TCLEs de procedimentos** (prick test, imunoterapia, ultrassom, procedimentos ambulatoriais) são consentimento **ético-médico** para o procedimento, não base legal LGPD; continuam sendo assinados pelo link `/termo`.
