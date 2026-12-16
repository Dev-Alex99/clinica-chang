# Auditoría de reglas clínicas: laboratorio, pediatría, GO, alergología y USG (2026-12-16)

Alcance: secciones 3 a 7 del checklist de validación clínica (`checklist-pt-BR.md`, versión del 11/12/2026) y los anexos B y C. Las secciones 1, 2 y 9 y el anexo D se auditan aparte.

Método, para cada ítem CRÍTICO:
1. Se comparó el checklist con el código.
2. Se contrastó el valor o la regla con una fuente vigente.
3. Se clasificó el ítem:
   - **CORRECTO:** la fuente coincide.
   - **INCORRECTO-INSEGURO:** la fuente contradice la regla sin ambigüedad y un paciente puede salir perjudicado.
   - **DEBATIBLE:** depende del laboratorio o de la práctica local, o las fuentes discrepan; lo decide la Dra. Adalfa.

Solo se corrigieron los INCORRECTO-INSEGURO con fuente inequívoca, siempre hacia el comportamiento más conservador (alertar más, nunca ocultar).

Ninguna corrección sustituye la validación médica: todas las reglas siguen pendientes de la Dra. Adalfa.

## Resumen

| Veredicto | Ítems |
|---|---|
| CORRECTO | 69 |
| DEBATIBLE | 26 |
| INCORRECTO-INSEGURO | 2 (PD2 corregido; Anexo C corregido el 2026-12-16 en `pediatrics_v2`) |
| Total | 97 (4 reglas + 44 analitos + 9 críticos de laboratorio; 4 PD + Anexo C; 9 GO; 14 alergología; 12 USG) |

Para el checklist, el código coincide con la descripción en todos los ítems revisados. Única salvedad: en G1, el texto "após os dois primeiros com intervalo de 1 ano" solo se muestra; el sistema aplica 3 años desde el último preventivo, incluso cuando solo hay uno.

Cambios en el código (rama de esta auditoría):
- **PD2 (corrección):** un escore Z más allá de ±4 ya no aparece como "Fora da tabela" sin dirección. Ahora se lee "< −4 (abaixo da tabela)" / "< P0,1", o "> +4 (acima da tabela)" / "> P99,9", en el resumen pediátrico y en la tabla de la curva. "Fora da tabela" queda solo para una edad sin fila en la tabla.
- **A11/A12 (red de seguridad):**
  - Cuando la última dosis tuvo una reacción sistémica, inmediata o tardía, la tarjeta de imunoterapia avisa: "reavalie o tratamento e ajuste (reduza) a dose".
  - Cuando la fecha prevista ya pasó, avisa: "um intervalo maior que o previsto pode exigir redução da dose".
  - Ninguno de los dos avisos bloquea.
- **G1/G3 (red de seguridad):** un último preventivo distinto de NILM, o una última mamografía BI-RADS 0 o 3–6, genera el recordatorio "último resultado alterado… seguir a conduta específica", a cualquier edad y con cualquier intervalo. Antes, el intervalo de rutina lo silenciaba.

## 3. Laboratorio

### Reglas

| Nº | Veredicto | Fuente | Acción |
|---|---|---|---|
| L2 | DEBATIBLE | Unidades de los laboratorios locales. Una PCR en mg/dL tecleada sin convertir no se distingue de una en mg/L. | Doctora: confirmar las unidades de los laboratorios que usa la clínica. Ticket T-LAB-3. |
| L3 | CORRECTO (comportamiento) / DEBATIBLE (comparación estricta) | Kost, JAMA 1990;263:704-7. Mayo Clinic Laboratories escribe sus límites como ≤/≥ (https://www.mayocliniclabs.com/it-mmfiles/DLMP_Critical_Values_-_Critical_Results_List.pdf). | El valor crítico prevalece sobre cualquier rango: correcto. **Decidido 2026-12-16, revisable por la doctora:** comparación inclusiva (≤ / ≥) en todos los valores críticos; Na 120 y glucemia 50 ya se marcan críticos. |
| L10 | CORRECTO | Factores derivados de la masa molar (Tietz). La urea tiene factor 6,0; el BUN tendría 2,8. | Ninguna. Vigilar que ningún laudo traiga BUN en lugar de urea. |
| L11 | DEBATIBLE | Thomas, EJIFCC 2003 (https://pmc.ncbi.nlm.nih.gov/articles/PMC6178782/). Mayo: Hb neonatal ≥ 24, glucemia < 4 semanas ≤ 40. | Los límites de adulto alertan de más en el neonato (Hb > 20), nunca de menos en Hb, K y glucemia. Ticket T-LAB-2: límites neonatales y pediátricos. |

### Faixas de referencia: los 44 analitos

Fuentes:
- Rangos de adulto de uso corriente (Tietz; rangos Roche de grandes laboratorios).
- SBC 2017 (https://www.scielo.br/j/abc/a/whBsCyzTDzGYJcsBY7YVkWn/).
- SBC 2025 (https://www.scielo.br/j/abc/a/tRJrwGzKX6C4GvMqdJpZcGk/).
- SBEM/SBPC-ML 2020 para la vitamina D (https://pmc.ncbi.nlm.nih.gov/articles/PMC10522078/).

| Nº | Veredicto | Fuente | Acción |
|---|---|---|---|
| L-T02–L-T16, L-T18–L-T23, L-T26–L-T33, L-T35, L-T37–L-T43 (37 analitos) | CORRECTO | Rangos de adulto de uso corriente; ADA/SBD para la glucemia y la HbA1c; SBC 2017 para el CT, el HDL y los TG | Ninguna. Varían con el laboratorio, y el médico puede teclear el rango del laudo. |
| L-T01 Hemoglobina | DEBATIBLE | OMS: 13 / 12 g/dL (el sistema usa 13,5 / 12) | Doctora |
| L-T17 LDL | DEBATIBLE | SBC 2025: meta < 115 en bajo riesgo, < 40 en riesgo extremo | Actualizar el texto mostrado a la SBC 2025 tras validación |
| L-T24 / L-T25 AST/ALT | DEBATIBLE | Los límites ≤ 40 / ≤ 41 son masculinos; en la mujer son ≈ ≤ 32 / ≤ 33 | Doctora: ¿rangos por sexo? |
| L-T34 25-OH-vitamina D | DEBATIBLE | SBEM/SBPC-ML 2020: 20–60 adecuado; 30–60 en grupos de riesgo; > 100 riesgo de toxicidad | Citar la revisión 2020; considerar un aviso por encima de 100 |
| L-T36 PCR | DEBATIBLE | Ver L2 (mg/L frente a mg/dL) | T-LAB-3 |
| L-T44 INR | DEBATIBLE | Un paciente anticoagulado dentro del objetivo (2–3) aparece como "Alto" | Doctora; ticket T-LAB-4 (rango objetivo si hay anticoagulante en uso) |

### Valores críticos

| Nº | Veredicto | Fuente | Acción |
|---|---|---|---|
| L-VC01 Potasio ≤ 2,8 / ≥ 6,0 (antes < 2,8 / > 6,2) | DEBATIBLE → **corregido** | Kost 2,8 / 6,2 confirmado. Listas actuales más estrictas por arriba: Mayo ≥ 6,0; Brown Health > 6,0 (https://www.brownhealth.org/centers-services/laboratories/health-care-provider-resources/critical-values-list); HC-UFTM/EBSERH > 6,1. Univ. of Iowa usa > 6,2 (https://www.healthcare.uiowa.edu/path_handbook/Appendix/Common/UN_CRIT_LAB_VAL.html). | **Decidido 2026-12-16, revisable por la doctora:** crítico desde ≥ 6,0 mmol/L (Mayo, Brown Health), hacia más alertas. |
| L-VC02 Sodio < 120 / > 160 | CORRECTO | Kost; Mayo ≤ 120 / ≥ 160 | Ninguna |
| L-VC03 Glucemia < 50 / > 400 | CORRECTO | Kost 46 / 484; Mayo ≤ 50 / ≥ 400 | Ninguna |
| L-VC04 Hemoglobina < 7 / > 20 | CORRECTO | Kost 6,6 / 19,9; Brown y Mount Sinai < 7,0 | Ninguna |
| L-VC05 Plaquetas < 50 / > 900 | CORRECTO | Kost 37 / 910; Mayo ≤ 40 / ≥ 1000 | Ninguna (más conservador) |
| L-VC06 Leucocitos < 2 / > 30 | CORRECTO | Kost 2,0 / 37; Mount Sinai < 2,5 / > 40 | Ninguna |
| L-VC07 Creatinina > 7 | DEBATIBLE | Kost 7,4; Brown > 5,0 en la primera determinación | Doctora: ¿> 5? T-LAB-5: regla delta |
| L-VC08 Neutrófilos < 0,5 | CORRECTO | Brown: CAN < 500 | Ninguna |
| L-VC09 INR > 4,5 | DEBATIBLE | Las listas van de ≥ 4,0 (Iowa) a > 5 (Brown) | Doctora |

No se encontró una lista numérica oficial de la SBPC/ML. Los POP de la EBSERH indican que cada laboratorio define la suya (RDC Anvisa 978/2025).

## 4. Pediatría

Fuentes:
- WHO, "Computation of centiles and z-scores" (https://cdn.who.int/media/docs/default-source/child-growth/growth-reference-5-19-years/computation.pdf).
- Paquete `anthro` de la OMS (https://cran.r-project.org/web/packages/anthro/anthro.pdf).
- WHO/UNICEF 2019 (https://www.who.int/publications/i/item/9789241515559).
- Caderneta da Criança, 6.ª ed. (https://tedi.medicina.ufmg.br/wp-content/uploads/2024/02/caderneta_crianca_menino_6ed.pdf).

| Nº | Veredicto | Fuente | Acción |
|---|---|---|---|
| PD1 | CORRECTO | OMS 2006 (0–5 años) y OMS 2007 (5–19 años). Peso/edad hasta 10 años y PC hasta 5 años. LMS restringido (SD23) solo en los indicadores de peso. | Ninguna |
| PD2 | INCORRECTO-INSEGURO → **corregido** | WHO Anthro calcula el Z hasta −6/+5 (peso), ±6 (talla) y ±5 (IMC, PC), y solo marca como implausible lo que queda fuera. Un WAZ < −3 es bajo peso grave. "Fora da tabela" sin dirección ocultaba la desnutrición más grave. | Ahora se muestra la dirección ("< −4 (abaixo da tabela)"). DEBATIBLE: mostrar el valor numérico de ±4 a −6/+5 (ticket T-PED-1). |
| PD3 | DEBATIBLE | Caderneta 6.ª ed.: corregir "até 2 anos de idade cronológica; até 3 anos, se IG < 28 semanas". El sistema corrige hasta 2 años para todos. | Con IG < 28 semanas, entre 2 y 3 años el Z sale más bajo: alerta de más, no de menos. Doctora; ticket T-PED-2. |
| PD4 | CORRECTO | Fenton 2013; INTERGROWTH-21st (este se usa hasta 64 semanas posconcepcionales) | Ninguna |
| Anexo C (marcos, PD7) | 0–12 m: DEBATIBLE. **≥ 12 m: INCORRECTO-INSEGURO → corregido (2026-12-16, `pediatrics_v2`).** | Caderneta 6.ª ed. (2024), págs. 81–85 | Ver abajo |

Anexo C, detalle:
- 0–12 meses: falta el grupo "sorri quando estimulado, abre as mãos…" y el sorriso social está desplazado a 2–4 meses.
- A partir de 12 meses, varios marcos están 6 a 24 meses más tarde que en la Caderneta, así que un retraso del desarrollo se notaría tarde:
  - "Usa colher, torre de 2 cubos, 3 palavras, anda para trás" corresponde a ≈ 15–18 m; el sistema lo pone en 18–24 m.
  - "Chuta a bola" corresponde a ≈ 18–24 m; el sistema lo pone en 2–3 años.
  - "Brinca com outras crianças" corresponde a ≈ 30–36 m; el sistema lo pone en 4–6 años.
  - "Torre de 8 cubos" no existe en la edición actual.
  - "Reconhece cores" es "emparelha cores" en la Caderneta.
- **Corregido el 2026-12-16 (T-PED-3):** las bandas se confirmaron a la vista en el PDF oficial (https://bvsms.saude.gov.br/bvs/publicacoes/caderneta_crianca_menino_6ed.pdf, págs. impresas 81–85, columnas coloreadas de "Idade em meses"):
  - Pág. 81: 0–1, 1–2, 2–4 y 4–6 meses. Pág. 82: 6–9, 9–12, 12–15 y 15–18 meses. Pág. 83: 18–24, 24–30, 30–36 y 36–42 meses. Pág. 84: 42–48, 48–54 y 54–60 meses. Pág. 85: 60–66 y 66–72 meses.
  - Cuatro marcos por banda, con el texto de la Caderneta.
  - Versión nueva del formulario, `pediatrics_v2` (`src/lib/clinical/forms/definitions/pediatrics-v2.ts`). Los prontuários de `pediatrics_v1`, firmados o en borrador, siguen con sus marcos; los nuevos se crean en v2.
  - Cada banda se muestra desde su inicio hasta el final de la banda siguiente: la Caderneta (pág. 79) manda revisar la "faixa etária anterior" cuando falta un marco.
  - La edad es la cronológica; la corrección por prematuridad (pág. 79) queda al médico.
  - Pendiente de validación por la doctora, como el resto.

## 5. Ginecología y obstetricia

Fuentes:
- Portaria Conjunta SAES/SECTICS nº 13/2025, DNA-HPV (https://www.cofen.gov.br/wp-content/uploads/2025/08/Rastreamento-Cancer-do-Colo-do-Utero.pdf).
- MS, Nota Técnica 626/2025, mamografía (https://agenciagov.ebc.com.br/noticias/202509/ministerio-da-saude-padroniza-informacoes-para-acesso-ao-exame-de-mamografia-no-sus).
- Hadlock 1984 (https://obgyn.utoronto.ca/sites/default/files/Hadlock%20Radiology%201984.pdf).
- Hadlock 1985 (https://obgyn.utoronto.ca/sites/default/files/Hadlock%20Model%20for%20EFW%20AC-FL-HC%20-%20AJOG%201985.pdf).
- NHS Scotland, tablas de CCN (https://www.pnsd.scot.nhs.uk/wp-content//Crown-Rump-Length-and-HC-dating-tables.pdf).

| Nº | Veredicto | Fuente | Acción |
|---|---|---|---|
| G1 | CORRECTO (transitorio) | Portaria 13/2025, Rec. 28: citología trienal tras dos anuales negativas solo donde el DNA-HPV aún no está disponible. La Portaria SAS 497/2016 está revocada. | **Red añadida:** un resultado alterado genera un recordatorio. Con un solo preventivo registrado, el sistema aplica 3 años (ticket T-GO-2). |
| G2 | DEBATIBLE | Portaria 13/2025: DNA-HPV a los 25 años, cada 5 años tras un negativo. Se termina con el último negativo por encima de 60 años; una mujer de más de 60 nunca testada se testa una vez. | Doctora. El tope fijo de 64 años deja sin recordatorio a la mujer de más de 64 nunca testada. Ticket T-GO-1. |
| G3 | CORRECTO | NT 626/2025: 50–74 años, cada 2 años | **Red añadida:** BI-RADS 0 o 3–6 genera un recordatorio |
| G4 | DEBATIBLE | NT 626/2025: el SUS no restringe la mamografía a los 40–49 años, tras orientar riesgos y beneficios | Doctora: ¿un recordatorio de decisión compartida? |
| G6 | CORRECTO | ACOG CO 700: DPP = DUM + 280 días | Ninguna (la ecografía del 1.er trimestre prevalece si hay discordancia) |
| G7 | CORRECTO | Robinson y Fleming 1975, con el factor 1,037 (BMUS/Loughna 2009); CCN válido hasta 84 mm | Ninguna |
| G8 | CORRECTO | Hadlock 1984: los cuatro coeficientes coinciden exactamente | Ninguna |
| G9 | CORRECTO | Hadlock 1984: coincide exactamente | Ninguna |
| G10 | CORRECTO | Hadlock 1985 (Hadlock IV): coincide exactamente | Ninguna |

## 6. Alergología

Fuentes:
- Heinzerling, Clin Transl Allergy 2013;3:3 (https://pmc.ncbi.nlm.nih.gov/articles/PMC3565910).
- AAAAI/ACAAI, Allergen Immunotherapy Practice Parameter Update 2026 (https://college.acaai.org/wp-content/uploads/2026/08/2026-Allergen-Immunotherapy-Practice-Parameter-Update.pdf).
- WAO 2020 (https://pmc.ncbi.nlm.nih.gov/articles/PMC7607509/).
- EAACI 2021 (Allergy 2022;77:357).
- WAO 2024, graduación de reacciones (https://pmc.ncbi.nlm.nih.gov/articles/PMC10867340/).

| Nº | Veredicto | Fuente | Acción |
|---|---|---|---|
| A1 | CORRECTO | Heinzerling 2013; SBP: pápula ≥ 3 mm | Ninguna |
| A2 | CORRECTO | Hace falta un control positivo reactivo para leer los negativos | Ninguna |
| A3 | DEBATIBLE | El corte de 3 mm en la salina es convencional, sin fuente literal | Doctora |
| A8 | DEBATIBLE | AAAAI/ACAAI 2026, tabla 12: inducción semanal y mantenimiento cada 4 semanas (hasta 6). El máximo de 120 días no tiene fuente. | Doctora; ticket T-ALE-1 (tabla de ajuste por atraso) |
| A9 | CORRECTO | AAAAI/ACAAI 2026: "direct monitoring… 30 minutes after SCIT injections" (recomendación fuerte) | Ninguna. Avisar al paciente de las reacciones tardías (≈ 15 % ocurren después de 30 min). |
| A10 | DEBATIBLE | WAO 2010/2017 sigue siendo válida; WAO 2024 trae una escala nueva de 5 grados | Doctora; ticket T-ALE-2 |
| A11 | DEBATIBLE → **red añadida** | AAAAI/ACAAI 2026, tabla 10: modificar la dosis o considerar suspender tras una reacción sistémica de grado 3–4 | Aviso en la tarjeta tras una reacción sistémica (inmediata o tardía) |
| A12 | DEBATIBLE → **red añadida** | AAAAI/ACAAI 2026, tabla 12: reducir la dosis según el atraso y la fase | Aviso cuando la fecha prevista ya pasó. La tabla completa queda en T-ALE-1. |
| A13 | DEBATIBLE | La observación de 30 min es obligatoria (A9); el sistema solo avisa al cerrar | Doctora |
| A15 | CORRECTO | WAO 2020; EAACI 2021 | Ninguna |
| A16 | CORRECTO | WAO 2020; EAACI 2021 | Ninguna |
| A17 | CORRECTO | WAO 2020: IM en la cara anterolateral del muslo, repetir cada 5–15 min, decúbito con las piernas elevadas, sentado si hay dificultad respiratoria. EAACI: "Do NOT stand up". El SAMU 192 es correcto. | Ninguna (la embarazada en decúbito lateral izquierdo es opcional) |
| A18 | CORRECTO | EAACI 2021 | Ninguna |
| A20 | DEBATIBLE | EAACI 2021: 0,15 mg de 7,5 a 25–30 kg y 0,3 mg a partir de 25–30 kg; la ASBAI usa 0,15 / 0,3 / 0,5 mg | Doctora: ¿orientación por peso en el plan? Ticket T-ALE-3 (adrenalina de 0,15 mg en el catálogo) |

## 7. Ultrasonografía

Fuentes:
- Tessler, JACR 2017 (https://wiki.radiology.wisc.edu/images/c/ca/TI-RADS_JACR_2017.pdf).
- ACR BI-RADS v2025, novedades (https://edge.sitecorecloud.io/americancoldf5f-acrorgf92a-productioncb02-3650/media/ACR/Files/RADS/BI-RADS/BIRADS-v2025-Whats-New.pdf).
- O-RADS US v2022 (https://radiopaedia.org/articles/ovarian-adnexal-reporting-and-data-system-ultrasound-o-rads-us).
- Grant et al., SRU 2003 (https://pmc.ncbi.nlm.nih.gov/articles/PMC7607093).
- ISUOG, gemelares 2025 (https://pmc.ncbi.nlm.nih.gov/articles/PMC11788470/).

| Nº | Veredicto | Fuente | Acción |
|---|---|---|---|
| U10 | CORRECTO | Tessler 2017: todos los puntos coinciden con el gráfico | Ninguna |
| U11 | DEBATIBLE (inocuo) | El ACR no define un total de 1 punto; TR1 y TR2 llevan la misma conducta (sin PAAF) | Doctora |
| U12 | CORRECTO | "Do not add further points for other categories"; probado con `endsScoring` | Ninguna |
| U13 | CORRECTO | Tessler 2017 | Añadir la nota del TR5 de 5–9 mm (PAAF por decisión compartida) tras validación |
| U14 | CORRECTO | El ACR suma los cinco descriptores | Ninguna |
| U15 | CORRECTO | BI-RADS v2025: los porcentajes no cambian. El sistema ya separa los dos 0. | La conducta de la categoría 6 en v2025 añade "terapia local definitiva". Texto: doctora. |
| U16 | DEBATIBLE | Práctica local | Doctora |
| U17 | CORRECTO (categorías) / DEBATIBLE (conductas) | O-RADS US v2022. O-RADS 1 vale solo en la premenopausia. | Doctora: revisar las conductas con la tabla oficial del ACR |
| U18 | CORRECTO | SRU 2003: 125–230 → 50–69 %, > 230 → ≥ 70 %, sin flujo → oclusión (la regla existe) | DEBATIBLE: la SRU exige una placa estimada ≥ 50 %, no solo "presente". En la suboclusión la VPS puede ser baja y la propuesta sería "< 50 %"; el médico confirma. Ticket T-USG-1. |
| U19 | DEBATIBLE | La SRU usa la razón ACI/ACC y la VDF como criterios secundarios | Ver T-USG-1 |
| U22 | DEBATIBLE | Cossman 1989: razón ≥ 2,0 → ≥ 50 %. Sin fuente localizada para "≥ 4,0 sugiere ≥ 75 %". El sistema no propone grado: lo elige el médico. | Doctora |
| U24 | CORRECTO | ISUOG 2025: MCDA cada 2 semanas desde las 16 semanas; MCMA a un centro terciario | Ninguna |

Anexo B (frases): sin hallazgos inseguros. Observaciones para la doctora:
- Varicocele: la ESUR 2020 dice "≥ 3 mm"; el texto del sistema dice "acima de 3 mm".
- Residuo posmiccional: "significativo > 50 mL" no tiene un corte único; la AUA usa > 300 mL para la retención crónica.
- Endometrio posmenopáusico > 4 mm: la ACOG lo aplica al sangrado posmenopáusico, no a la mujer asintomática.
- Polihidramnios: la SMFM usa ILA ≥ 24 cm.

## Redes de seguridad que faltan (tickets propuestos)

| Ticket | Descripción | Riesgo que cubre |
|---|---|---|
| T-LAB-1 | Valores críticos de calcio, magnesio, bilirrubina neonatal y troponina, después de añadir esos analitos | Pánico no detectado |
| T-LAB-2 | Límites críticos y rangos neonatales y pediátricos (L1, L11) | Alertas inadecuadas en el niño |
| T-LAB-3 | Unidad seleccionable por analito (al menos la PCR en mg/dL o mg/L) con conversión | PCR mal interpretada (L2) |
| T-LAB-4 | Rango objetivo del INR cuando hay un anticoagulante en "Medicações em uso" | Falsa alarma o normalización |
| T-LAB-5 | Regla delta (creatinina, Hb) frente al resultado anterior | Deterioro agudo no detectado |
| T-LAB-6 | Acuse de recibo obligatorio y auditado de los valores críticos en la bandeja (ticket: `tickets/T-LAB-6-acuse-valores-criticos.md`) | Crítico visto sin acción |
| T-PED-1 | Mostrar el Z numérico hasta los límites de la OMS (−6/+5, ±6, ±5) y marcar como implausible lo que queda fuera | Precisión en la desnutrición grave |
| T-PED-2 | Edad corregida hasta 3 años si la IG es < 28 semanas (Caderneta) | Lectura del prematuro extremo |
| T-PED-3 | **Hecho (2026-12-16):** marcos del desarrollo según la Caderneta 6.ª ed., en `pediatrics_v2` | Retraso del desarrollo detectado tarde |
| T-PED-4 | Alerta de cruce de canales: caída de más de 2 líneas de Z entre consultas, y de PC fuera de ±2 Z (micro- o macrocefalia) | Fallo de crecimiento o microcefalia |
| T-GO-1 | Rastreo por DNA-HPV (Portaria 13/2025): tipo de examen, intervalo de 5 años y regla de fin a partir de 60 años | Recordatorios incorrectos |
| T-GO-2 | Registrar el historial de preventivos (no solo el último) para aplicar "dos anuales antes de trienal" | Segundo preventivo olvidado |
| T-GO-3 | Alerta de medicamento teratogénico en gestante (isotretinoína, varfarina, IECA, valproato) | Daño fetal |
| T-ALE-1 | Tabla de ajuste de dosis por atraso (AAAAI/ACAAI 2026, tabla 12) | Reacción sistémica tras un atraso |
| T-ALE-2 | Escala WAO de reacciones sistémicas (grados 1–5) | Graduación imprecisa |
| T-ALE-3 | Adrenalina de 0,15 mg en el catálogo y orientación por peso en el plan de anafilaxia | Sobredosis o infradosis pediátrica |
| T-ALE-4 | Aviso de betabloqueante o IECA en uso en un paciente con imunoterapia o plan de anafilaxia | Anafilaxia refractaria |
| T-USG-1 | Carótida: exigir una placa estimada ≥ 50 %, usar la razón ACI/ACC y la VDF, y avisar de una posible suboclusión con VPS baja y placa extensa | Estenosis grave subestimada |
| T-USG-2 | Marcado automático de TN ≥ 3,5 mm, ILA < 5 / ≥ 24 cm, atrio ≥ 10 mm, prega nucal ≥ 6 mm (U23, U25, U27) | Hallazgo obstétrico no destacado |

## Prioridades para la Dra. Adalfa

1. Potasio crítico ≥ 6,0 y comparación inclusiva (≤ / ≥) en todos los valores críticos: decidido el 2026-12-16 hacia más alertas; confirmar o revisar.
2. Marcos del desarrollo (Anexo C): revisar `pediatrics_v2`, ya con las bandas de la Caderneta 6.ª ed. (págs. 81–85).
3. Rastreo del cuello uterino: pasar al DNA-HPV (Portaria 13/2025) y a la nueva regla de fin.
4. Imunoterapia: tabla de ajuste por atraso y el máximo de 120 días.
5. Carótida: placa ≥ 50 % y suboclusión.
