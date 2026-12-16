# Auditoría de reglas clínicas: prescripción, interacciones y signos vitales (2026-12-16)

**Alcance:** secciones 1 (Prescripción y Portaria 344), 2 (Interacciones y alergias) y 9 (Signos vitales y triaje) de la lista de validación clínica (`checklist-pt-BR.md`, versión del 11/12/2026), y el Anexo D (posología por defecto del catálogo).

**Método:** para cada ítem se localizó el código, se comprobó que la lista lo describe bien y se contrastó el valor con una fuente actual. Solo se corrigió lo que la fuente contradice sin ambigüedad y podía dañar a un paciente o dejar pasar una receta inválida, siempre hacia el comportamiento más conservador: más avisos, nunca un bloqueo silencioso ni un aviso menos. Cada corrección tiene un test que cita su fuente.

**Veredictos:**
- **CORRECTO:** la fuente respalda la regla.
- **INCORRECTO-INSEGURO:** la fuente la contradice y el sistema podía dañar o dejar pasar una receta inválida. Corregido en esta rama.
- **DISCUTIBLE:** requiere la decisión de la médica. Incluye las reglas más estrictas que la norma: no se relajan sin ella.

**Resumen (41 ítems):** 19 CORRECTO, 8 INCORRECTO-INSEGURO (corregidos), 14 DISCUTIBLE.

## Fuentes principales

- [F1] Portaria SVS/MS nº 344/1998, texto republicado: https://bvsms.saude.gov.br/bvs/saudelegis/svs/1998/prt0344_12_05_1998_rep.html (arts. 43, 46, 52, 55, 57, 59).
- [F2] Anexo I consolidado (listas), publicado con la RDC Anvisa nº 999 de 24/11/2025 (DOU 26/11/2025): https://www.gov.br/anvisa/pt-br/assuntos/medicamentos/controlados/RDC9992025.pdf
- [F3] RDC Anvisa nº 471/2021 (antimicrobianos): https://www.legisweb.com.br/legislacao/?id=409766
- [F4] Bula de la azitromicina (ANVISA, genéricos): https://consultaremedios.com.br/azitromicina/bula
- [F5] Bula de la simvastatina, contraindicaciones: https://bula.com.br/sinvastin/interacao-medicamentosa
- [F6] Domperidona: bula (Peridona/Motilium) https://drconsulta.com/conteudo/peridona-bula/ y referral de la EMA (EMA/465179/2014) https://www.ema.europa.eu/pt/documents/referral/domperidone-article-31-referral-annex-iii_pt.pdf
- [F7] CredibleMeds, lista QTdrugs, "Known Risk of TdP": https://crediblemeds.org
- [F8] Kowalski ML et al., EAACI/ENDA, *Allergy* 2013;68:1219-32, doi:10.1111/all.12260 (hipersensibilidad cruzada a AINE, pirazolonas incluidas).
- [F9] Etiquetas FDA de ISRS e IRSN (Cymbalta §5.5, Effexor XR §5.4), "Increased Risk of Bleeding".
- [F10] Bula de Novalgina gotas: https://drconsulta.com/conteudo/novalgina-gotas-bula/
- [F11] Bula de ibuprofeno 100 mg/mL gotas (Medley): https://drconsulta.com/conteudo/ibuprofeno-gotas-medley-bula/
- [F12] ADA Standards of Care in Diabetes, sección 6 (hipoglucemia nivel 1 < 70 mg/dL).
- [F13] 2018 ACC/AHA/HRS Bradycardia Guideline, Kusumoto et al., *Circulation* 2019;140:e382 (bradicardia sinusal < 50 lpm).
- [F14] BTS Guideline for oxygen use in adults 2017 (objetivo de SpO₂ 94–98 %).
- [F15] Practice parameter de alergia a fármacos AAAAI/ACAAI 2022 (penicilina y cefalosporinas; mito del "yodo").
- [F16] Diretriz Brasileira de Hipertensão Arterial 2020 (SBC): HA ≥ 140/90 mmHg.

## 1. Prescripción y Portaria 344

| Nº | Veredicto | Fuente | Acción |
|---|---|---|---|
| P1 | DISCUTIBLE (más estricto que la norma) | F2, lista A2, adendos 2 y 3: codeína (≤ 100 mg por unidad, ≤ 2,5 %) y tramadol (≤ 100 mg por unidad) van en RCE de 2 vías | Ninguna. El tramadol 50 mg y el paracetamol + codeína 30 mg pueden ir en RCE; el sistema los bloquea. Relajarlo es decisión de la médica. La descripción de la lista es exacta. |
| P2 | CORRECTO | F2, lista B1: el zolpidem figura sin adendo de excepción (RDC 784/2023 vigente en la lista de 2025) | Ninguna. |
| P3 | DISCUTIBLE | F1, art. 55: la RCE también sirve para los adendos de A1, A2 y B1 | La regla "solo C1/C5" es exacta para lo que el sistema emite hoy, pero ya no lo es para el fenobarbital y el perampanel, que esta rama manda a la RCE (lista B1, adendos 2 y 9). Depende de P1. |
| P4 | CORRECTO | F1, art. 59: máximo 60 días para C1/C5 | Ninguna. Contar el mes como 30 días es conservador. |
| P5 | DISCUTIBLE (más estricto que la norma) | F1, art. 59, párrafo único: anticonvulsivantes y antiparkinsonianos hasta 6 meses | Ninguna. La pregabalina y la gabapentina se usan sobre todo para dolor, así que la médica debe decidir cuándo se aplican los 6 meses. |
| P6 | CORRECTO | F1, art. 59 (el límite exige una duración medible) | Ninguna. |
| P7 | INCORRECTO-INSEGURO (corregido) | F2 | Las 32 sustancias de la lista tienen la clasificación correcta, pero faltaban muchas de uso común. Al teclearlas solo salía el aviso "fora do catálogo" y podían imprimirse en una receta simple. Se añadieron 39 de C1 (valproato, lítio, aripiprazol, levetiracetam, fluvoxamina, desvenlafaxina, IMAO…), 15 de B1 (clobazam, cloxazolam, zopiclona, modafinila…), fenobarbital y perampanel en RCE, anorexígenos B2, cuatro opioides A1, lisdexanfetamina y dexanfetamina (A3) y tres anabolizantes C5. El carisoprodol (B1 desde 11/2025) queda sin control porque se vende sin retención (adendo 16). Test: `controlled-substances-anvisa-lists.test.ts`. |
| P8 | DISCUTIBLE (más estricto que la norma) | F2, lista C2, adendo 2: los retinoides tópicos se venden con receta y sin retención | Ninguna. La isotretinoína tópica podría salir en receta simple. |
| P9 | CORRECTO | F1, art. 55 (campos obligatorios por medicamento) | Ninguna. |
| P10 | INCORRECTO-INSEGURO (corregido) | F1, art. 57: "no máximo 3 (três) substâncias constantes da lista C1" por receta | Todos los C1 iban en una sola RCE, que la farmacia debía rechazar. Ahora la emisión agrupada imprime una RCE más a partir de la cuarta sustancia C1 (los C5 no cuentan) y la política de documento único rechaza una RCE con más de tres (`CONTROLLED_C1_SUBSTANCE_LIMIT_EXCEEDED`). Test: `controlled-c1-limit.test.ts`. |
| P11 | DISCUTIBLE | Sin norma que lo exija; es una elección de producto | Ninguna. |
| P12 | DISCUTIBLE | F3: la RDC no excluye los tópicos; el alcance depende de la IN vigente (IN 360/2025) | Ninguna. Exigir retención es conservador. Hay que revisar la IN antes de relajarlo. |
| P13 | CORRECTO | F1, art. 52 §1 (validez de 30 días) y modelo del Anexo XVII | Ninguna. El PDF imprime "1ª via – Retenção da Farmácia ou Drogaria" y "2ª via – Orientação ao Paciente". |
| P14 | DISCUTIBLE (prioritario) | Sin fuente normativa | Ninguna. La descripción es exacta (`prescription-medication-sync.ts`): una toma "se necessário" no entra en "em uso", así que un tramadol PRN no se cruza con un ISRS prescrito después. Lo más conservador sería incluirlo con fecha de fin. Decide la médica. |
| P15 | INCORRECTO-INSEGURO (corregido en parte) | F4, F10, F11; ver el Anexo D | Azitromicina y dipirona gotas corregidas; el resto, en la tabla del Anexo D. |

## 2. Interacciones y alergias

| Nº | Veredicto | Fuente | Acción |
|---|---|---|---|
| I1 | CORRECTO | Boyer & Shannon, NEJM 2005; FDA Drug Safety Communication 2011 (linezolida) | Ninguna. |
| I2 | DISCUTIBLE | F9 y bulas de los anticoagulantes | El AINE/AAS como crítico es correcto. La amoxicilina y la azitromicina potencian la varfarina (INR), pero no hay interacción relevante con rivaroxabana, apixabana ni dabigatrana: es un exceso de alertas críticas, conservador. |
| I3 | CORRECTO | Bula de la varfarina | Ninguna. |
| I4 | CORRECTO | Boyer & Shannon 2005; bula del tramadol | Ninguna. |
| I5 | CORRECTO | FDA boxed warning 2016 (benzodiacepina + opioide) | Ninguna. |
| I6 | CORRECTO | Bula de la espironolactona (vigilar el potasio) | Ninguna. |
| I7 | CORRECTO | Bulas de IECA/BRA | Ninguna. Ver el ticket de la "triple whammy". |
| I8 | INCORRECTO-INSEGURO (corregido) | F9 | Los IRSN tienen el mismo aviso de sangrado que los ISRS: se añadieron a la regla con AINE. Ninguna regla cubría ISRS/IRSN + anticoagulante: se creó como aviso. |
| I9 | INCORRECTO-INSEGURO (corregido) | F6, F7 | La regla solo cruzaba tres antibióticos con amiodarona u ondansetrona. Ahora avisa ante dos fármacos cualesquiera con riesgo conocido de TdP: claritromicina, eritromicina, moxifloxacino, domperidona, haloperidol, clorpromazina, citalopram, escitalopram, sotalol y metadona, además de los anteriores. Domperidona + inhibidor potente de la CYP3A4 (claritromicina, eritromicina, itraconazol, posaconazol, voriconazol) pasa a crítico, porque está contraindicado. |
| I10 | INCORRECTO-INSEGURO (corregido) | F5 | La bula contraindica la simvastatina con claritromicina, eritromicina, azoles, genfibrozila, ciclosporina y danazol, y el sistema solo avisaba. Ahora es crítico. Azitromicina y anlodipino siguen como aviso. El cetoconazol se dejó fuera a propósito: el del catálogo es una crema sin efecto sistémico y el nombre no distingue la crema del comprimido. |
| I11 | DISCUTIBLE | — | Ninguna. Faltan la trazodona, otros opioides y otras benzodiacepinas en las reglas de interacción (ver tickets). |
| I12 | INCORRECTO-INSEGURO (corregido) | F8, F15 | Una alergia a un AINE no decía nada al prescribir dipirona, ni al revés. Ahora es un aviso de reactividad cruzada en ambos sentidos. Se añadieron cetorolaco, etoricoxibe, indometacina, tenoxicam y ácido mefenámico a la clase AINE (alergias e interacciones). Penicilina → cefalosporina como aviso: CORRECTO según F15. Amiodarona en el grupo "iodo": DISCUTIBLE, porque F15 descarta la reactividad cruzada del "yodo" (sobra la alerta). Faltan los carbapenémicos (ver tickets). |
| I13 | DISCUTIBLE | — | Ninguna. Es conservador. |
| I14 | DISCUTIBLE | — | Ninguna. |
| I15 | CORRECTO | — | Ninguna. |
| I16 | CORRECTO | Bulas de heparinas y fondaparinux | Ninguna. |
| I17 | CORRECTO | Boyer & Shannon 2005; bulas de selegilina y rasagilina (asociación no recomendada o contraindicada) | Ninguna. El crítico es conservador para los IMAO-B. |

## 9. Signos vitales y triaje

| Nº | Veredicto | Fuente | Acción |
|---|---|---|---|
| V1 | CORRECTO | F16 | Ninguna. |
| V2 | CORRECTO (adultos) | ATLS/Surviving Sepsis (PAS < 90) | Ninguna. En niños marca de más (PALS: < 70 + 2 × edad), lo que es conservador. |
| V3 | DISCUTIBLE | — | Ninguna. |
| V4 | CORRECTO | F14 | Ninguna. En la EPOC (objetivo 88–92 %) marca de más. |
| V5 | CORRECTO (adultos) | — | Ninguna. |
| V6 | INCORRECTO-INSEGURO (corregido) | F12 | No había etiqueta de hipoglucemia: se añade "Hipoglicemia" con glucemia capilar < 70 mg/dL. |
| V7 | DISCUTIBLE | PALS/AHA; OMS AIEPI (taquipnea: ≥ 60 < 2 meses, ≥ 50 de 2 a 12 meses, ≥ 40 de 1 a 5 años) | La lista es exacta y los umbrales de adulto marcan de más en niños, salvo la FR, que no se marca nunca. Sin la edad en `flagsOfTriageValues` no es un cambio pequeño (ticket). Se añade "Bradicardia" con FC < 50 (F13) para todas las edades. |
| V8 | DISCUTIBLE | — | Ninguna. |
| V9 | CORRECTO | — | Ninguna. |

## Anexo D: posología por defecto (ítems revisados)

| Ítem | Veredicto | Fuente | Acción |
|---|---|---|---|
| Azitromicina 500 mg y 200 mg/5 mL, 5 días | INCORRECTO-INSEGURO (corregido) | F4: 500 mg/día × 3 días (1,5 g); niños 10 mg/kg/día × 3 días (30 mg/kg) | Pasa a 3 días (y "1 caixa (3 comprimidos)"). El defecto anterior daba un 67 % más de dosis total. |
| Dipirona 500 mg/mL gotas, "20 a 40 gotas" | INCORRECTO-INSEGURO (corregido) | F10: dosis de adultos y mayores de 15 años (1 gota = 25 mg); de 9 a 15 kg, 3 a 10 gotas | El texto pasa a "20 a 40 gotas (adultos e maiores de 15 anos; criança: conforme peso)". |
| Paracetamol 200 mg/mL, 1 gota/kg (máx. 35) | CORRECTO | Bula del paracetamol gotas 200 mg/mL | Ninguna. |
| Ibuprofeno 100 mg/mL, 1 gota/kg (máx. 20) | CORRECTO | F11 | Ninguna. |
| Enalapril 20 mg 12/12 h | DISCUTIBLE | Bula: máximo 40 mg/día | El defecto es la dosis máxima. |
| Alopurinol 300 mg 1×/día | DISCUTIBLE (prioritario) | ACR 2020 Gout Guideline: iniciar con ≤ 100 mg/día (≤ 50 mg en ERC 4+) por el riesgo de hipersensibilidad grave | Ninguna. El catálogo solo tiene el comprimido de 300 mg. |
| Zolpidem 10 mg | DISCUTIBLE | FDA 2013: 5 mg en mujeres | Ninguna (además está bloqueado, P2). |
| Adrenalina autoinyectable 0,3 mg | DISCUTIBLE | WAO Anaphylaxis Guidance 2020: 0,15 mg de 7,5 a 25 kg | Ninguna. Falta una presentación de 0,15 mg; hay que confirmar la disponibilidad en Brasil. |
| Ipratrópio 0,25 mg/mL, 20 a 40 gotas | DISCUTIBLE | Bula: dosis de adulto; de 6 a 12 años, 20 gotas | Ninguna (baja toxicidad). |
| Ácido fólico 5 mg en uso continuo | DISCUTIBLE | — | Ninguna. |

## Redes de seguridad que faltan (tickets propuestos)

1. **Umbrales de signos vitales por edad** (V7): pasar la fecha de nacimiento a `flagsOfTriageValues` y usar rangos PALS/AIEPI para FC, FR y PAS. Añadir taquipnea.
2. **Dosis máxima diaria**: calcular mg/día a partir de dosis × frecuencia y avisar por encima del máximo de la bula (paracetamol 4 g, dipirona 4 g, ibuprofeno 2,4 g…).
3. **Dosis pediátrica sin peso**: avisar si un ítem "conforme peso" o en gotas/kg se prescribe sin un peso registrado reciente, y si un defecto de adulto (dipirona gotas, ipratrópio) se prescribe a un menor de 12 años.
4. **"Se necessário" en la lista de medicación en uso** (P14), con la fecha de fin de la duración, para que las interacciones posteriores lo vean.
5. **Grupo de carbapenémicos** en las alergias, con un aviso cruzado con penicilinas (F15).
6. **"Triple whammy"**: IECA/BRA + diurético + AINE (lesión renal aguda).
7. **Codeína y tramadol en menores de 12 años** (contraindicados; ANVISA/FDA 2017): aviso por edad.
8. **Otros límites de la Portaria 344**: 5 ampollas por receta (art. 59) y 30 días de tratamiento en la Notificação A (art. 43), aunque hoy el sistema no las imprime.
9. **Adendos A2 (P1)**: si la médica lo confirma, tramadol ≤ 100 mg y codeína ≤ 100 mg por unidad en RCE, con su prueba de dosis por unidad.
10. **Completar las clases de interacción** (I11): trazodona en el grupo serotoninérgico, opioides A1 y benzodiacepinas B1 en la regla benzodiacepina + opioide.
