# 02. Estándares de Salud y Cumplimiento Regulatorio (Brasil)

Este documento define los estándares clínicos, demográficos y legales de Brasil que **CuraDesk** adopta por diseño. Su cumplimiento garantiza interoperabilidad futura con el sistema público (**e-SUS APS / RNDS**), seguridad jurídica para los profesionales (**CFM** y **CFP/CRP-03**) y protección de datos sensibles de salud (**LGPD**).

---

## 1. Alineación con e-SUS APS / PEC / CadSUS

Aunque CuraDesk opera en clínicas privadas de Bahia, su modelo de datos demográfico y clínico se alinea con el **Prontuário Eletrônico do Cidadão (PEC / e-SUS APS)** y el **Cartão Nacional de Saúde (CadSUS)** del Ministerio de Salud de Brasil. Esto asegura buenas prácticas probadas a escala nacional y facilita futuras exportaciones o integraciones.

### 1.1 Campos Demográficos del Paciente (*Cadastro do Paciente*)

| Campo (PT-BR) | Nivel | Formato / Regla de Validación | Justificación (CadSUS / e-SUS / Legal) |
| :--- | :--- | :--- | :--- |
| **Nome Completo** | Obligatorio | Texto sin abreviaturas (nombre civil) | Identificación legal en documentos clínicos. |
| **Nome Social** | Opcional (prioritario en UI) | Texto libre | Decreto nº 8.727/2016 y Carta de Derechos de Usuarios del SUS. Si existe, se muestra primero en agenda, fila y llamados. |
| **CPF** (*Cadastro de Pessoas Físicas*) | Obligatorio* | 11 dígitos + validación de dígito verificador | Identificador único civil y clave principal de unificación en CadSUS/RNDS (*menores sin CPF pueden usar temporalmente el CPF del responsable*). |
| **CNS** (*Cartão Nacional de Saúde*) | Recomendado | 15 dígitos + validación módulo 11 (inicia en `1`, `2`, `7`, `8` o `9`) | Identificador oficial del ciudadano en el SUS/e-SUS. |
| **Data de Nascimento** | Obligatorio | `AAAA-MM-DD` (UI: `DD/MM/AAAA`) | Cálculo de edad, reglas pediátricas/preferenciales y desambiguación. |
| **Sexo Biológico** | Obligatorio | `M` (Masculino), `F` (Feminino), `I` (Ignorado) | Estándar CadSUS/e-SUS para referencia clínica y de laboratorio. |
| **Identidade de Gênero** | Recomendado | Lista e-SUS (Mulher cis, Homem cis, Mulher trans, Homem trans, Travesti, Não-binário, Outro, Prefere não informar) | Acogida humanizada y alineación con ficha individual e-SUS APS. |
| **Raça / Cor (IBGE)** | Obligatorio | `Branca`, `Preta`, `Parda`, `Amarela`, `Indígena` (+ `Sem informação` solo excepcional) | Obligatorio en sistemas de información en salud de Brasil (Portaria GM/MS nº 344/2017). |
| **Nome da Mãe** | Obligatorio | Texto completo (o marca explícita *"Desconhecido"*) | Clave primaria de desambiguación en CadSUS cuando faltan documentos. |
| **Nome do Pai** | Opcional | Texto completo | Dato complementario CadSUS. |
| **Endereço Completo** | Recomendado (CEP/Municipio obligatorios) | `CEP` (8 dígitos, autocompletado vía ViaCEP), `Logradouro`, `Número`, `Complemento`, `Bairro`, `Município`, **`Código IBGE` (7 dígitos)**, `UF` (default `BA`) | El código IBGE del municipio es requisito indispensable para compatibilidad con e-SUS APS / SISAB. |
| **Telefone / WhatsApp** | Obligatorio | Formato brasileño con DDD: `(71) 9XXXX-XXXX` + indicador `is_whatsapp` | Confirmación de citas y contacto asistencial. |
| **E-mail** | Opcional | Formato RFC válido | Envío opcional de *laudos* o copias de prontuario (con consentimiento). |
| **Contato de Emergência** | Recomendado | Nombre, parentesco y teléfono con DDD | Seguridad del paciente ante intercurrencias en clínica. |
| **Alergias Conhecidas** | Recomendado (alerta transversal) | Lista estructurada + marca *"Nega alergias"* / *"Não informado"* | Crítico para seguridad del paciente y núcleo de la especialidad de Alergología. |

---

## 2. Codificación y Estructura Clínica

### 2.1 Método SOAP (Evolución Ambulatoria)

Siguiendo el estándar del **PEC / e-SUS APS**, las evoluciones médicas ambulatorias (*Clínica Geral* y *Alergologia*) utilizan el registro orientado por problemas **SOAP**:

- **S — Subjetivo (*Subjetivo*):** Motivo de consulta (*queixa principal*), historia de la enfermedad actual (HDA), relato del paciente y códigos **CIAP-2** de motivo de consulta.
- **O — Objetivo (*Objetivo*):** Signos vitales (*PA, FC, FR, Temp, SpO₂, Peso, Altura, IMC*), examen físico dirigido, resultados de exámenes previos o pruebas alérgicas (*Prick Test*).
- **A — Avaliação (*Avaliação*):** Impresión diagnóstica, hipótesis o problema activo, codificado con **CID-10** y/o **CIAP-2**.
- **P — Plano (*Plano*):** Conducta terapéutica, prescripciones (*receituário*), solicitud de exámenes, orientaciones, retorno y derivaciones (*encaminhamentos*).

> **Adaptación por especialidad:**
> - **Ultrassonografia:** Utiliza una estructura de **Laudo Diagnóstico** (Indicación clínica, Técnica, Descripción anatómica por plantilla, Impresión diagnóstica / Conclusión y Anexos de imagen/PDF).
> - **Psicologia:** Utiliza una estructura específica conforme a la **Resolução CFP nº 01/2009** (Motivo de demanda, Evolución de sesión, Procedimientos técnico-científicos adoptados y Encaminhamentos), separada del SOAP médico general.

### 2.2 Catálogos Oficiales Brasileños

| Estándar | Descripción | Uso en CuraDesk |
| :--- | :--- | :--- |
| **CID-10** | *Classificação Internacional de Doenças — 10ª Revisão* (DATASUS) | Diagnósticos en `Avaliação`, certificados médicos (*atestados*, solo con autorización expresa del paciente) y estadísticas. El modelo de datos incluye columna `coding_system` para soportar **CID-11** en el futuro sin romper historial. |
| **CIAP-2** | *Classificação Internacional de Atenção Primária — 2ª Edição* | Motivos de consulta (`S`), problemas evaluados (`A`) y procedimientos (`P`) en *Clínica Geral*, alineado 100% con e-SUS APS. |
| **CBO** | *Classificação Brasileira de Ocupações* (6 dígitos) | Asociado al perfil de cada profesional de salud. Ejemplos:<br>• `2251-25` Médico Clínico (*Clínica Geral*)<br>• `2515-10` Psicólogo Clínico (*Psicologia*)<br>• `2251-10` Médico Alergista e Imunologista (*Alergologia*)<br>• `2253-20` Médico em Radiologia e Diagnóstico por Imagem (*Ultrassonografia*) |
| **CNES** | *Cadastro Nacional de Estabelecimentos de Saúde* (7 dígitos) | Configurado en los datos maestros de la clínica y mostrado en encabezados oficiales de documentos clínicos y futuras exportaciones. |

#### 2.2.1 Fuente y licencia del catálogo CID-10 (spec 04, D9)

- **Fuente:** las tablas oficiales del CID-10 publicadas por **DATASUS / Ministério da Saúde** (`CID10CSV.zip`, versión V2008: `CID-10-CAPITULOS.CSV`, `CID-10-CATEGORIAS.CSV` y `CID-10-SUBCATEGORIAS.CSV`), en `http://www2.datasus.gov.br/cid10/V2008/downloads/CID10CSV.zip`. Descargadas el **2026-12-11**.
- **Contenido:** todas las categorías (`N39`) y subcategorías (`N39.0`) —14.233 códigos—, con la descripción oficial en pt-BR y la restricción de sexo de DATASUS (`RESTRSEXO`). Una categoría sin subdivisiones toma la restricción de su propia fila; una con subdivisiones, la que comparten todas ellas (si no la comparten, no tiene).
- **Conversión:** `pnpm catalog:cid10 <carpeta con el zip extraído> <fecha de descarga>` (`src/cli/build-cid10-catalog-main.ts`) reescribe `docker/cid-ciap-catalog.json`: lee los CSV en ISO-8859-1, guarda los códigos con punto (DATASUS escribe `N390`), anota la fuente, la fecha y la atribución en el campo `cid10Source` del propio fichero, conserva como inactivo cualquier código anterior que DATASUS ya no liste (salvo las adiciones locales, que siguen activas), mantiene los sinónimos de cada código y copia CIAP-2 sin cambios.
- **Carga:** el `bootstrap` de cada despliegue sincroniza `cid10_codes` con el fichero: inserta los nuevos, actualiza descripción, categoría, restricción de sexo y sinónimos, y marca `is_active = false` los que desaparecen. Nunca borra, porque `clinical_records` y `patient_conditions` citan los códigos con FK; un prontuario firmado guarda solo el código y sigue mostrando su descripción.
- **Licencia y atribución:** la CID-10 es una clasificación de la **Organização Mundial da Saúde (OMS)**; la traducción oficial al portugués es del Centro Colaborador da OMS para a Classificação de Doenças em Português (CBCD/FSP-USP) y DATASUS la publica para uso público en sistemas de información de salud. Toda pantalla o documento que lo requiera cita: *"Fonte: DATASUS/Ministério da Saúde. CID-10 © Organização Mundial da Saúde (OMS); tradução do Centro Colaborador da OMS para a Classificação de Doenças em Português, CBCD/FSP-USP."* Depender de esta atribución es aceptable para CuraDesk (decisión OD2 de Alejandro, 2026-12-11).
- **Adiciones locales (review I10):** la tabla V2008 de DATASUS no trae las actualizaciones posteriores de la OMS. El fichero añade `U07.1` *COVID-19, vírus identificado* (código de uso emergencial de la OMS, marzo de 2020; Ministério da Saúde, *Orientações para codificação das causas de morte relacionadas à covid-19*, 2025) y `A92.5` *Doença pelo vírus Zika* (OMS, CID-10 versión 2019, actualización de 2016; https://icd.who.int/browse10/2019/en#/A92.5). Cada una lleva su fuente en el campo `localAddition` y el conversor la conserva activa hasta que DATASUS liste el código. La traducción de `A92.5` es nuestra (la OMS publica *Zika virus disease*); pendiente de validación (Dra. Adalfa).
- **Correcciones locales (ticket 21):** DATASUS imprime `J21.9` como *Bronquite aguda não especificada* (el texto de `J20.9`) dentro de la categoría *J21 Bronquiolite aguda*; la OMS la titula *Acute bronchiolitis, unspecified*. El fichero la corrige a *Bronquiolite aguda não especificada* con el campo `localCorrection` (texto de DATASUS que sustituye, fuente y URL); el conversor la mantiene mientras DATASUS siga imprimiendo ese texto y la descarta si lo cambia. El hash de un prontuario firmado cubre solo el código, así que la corrección no altera ninguno.
- **Sinónimos (review I10):** las descripciones oficiales no contienen los nombres de uso diario ni las siglas (AVC, DPOC, DRGE, TDAH, burnout, azia…). El campo `synonyms` de cada entrada (≈120 códigos, sembrados a partir de las descripciones escritas a mano del catálogo anterior y de siglas comunes) entra en la búsqueda pero nunca se muestra ni se imprime: la pantalla y el PDF usan siempre la descripción oficial. Cambiarlos solo exige editar el fichero y desplegar; el `bootstrap` los sincroniza sin migración. `src/lib/catalogs/cid10-synonyms.test.ts` contrasta cada sinónimo con la descripción oficial de su código (ticket 21: «DPOC exacerbada» pasa a `J44.1`, «colecistite aguda» a `K81.0` y «pielonefrite» sin más a `N12`); un sinónimo nuevo sin revisar hace fallar el test.
- **CIAP-2:** sin cambios en esta spec; su licencia comercial (WONCA/SBMFC) queda por confirmar.

### 2.3 Calculadoras obstétricas (spec 04, D5)

> **Pendiente de validación clínica (Dra. Adalfa):** fórmulas, coeficientes e intervalos de validez.

Funciones puras en `src/lib/clinical/calculators/obstetric-calculators.ts`, citadas por su `CalculatorId` desde las definiciones de formulario y de exame (`calculator-registry.ts`). Fuera del intervalo de validez devuelven `OUT_OF_RANGE` con el intervalo; nunca extrapolan.

| `CalculatorId` | Fórmula | Fuente | Intervalo de validez |
| :--- | :--- | :--- | :--- |
| `naegele_lmp` | DPP = DUM + 280 días; IG = días desde la DUM | Naegele (1830), en la forma del ACOG (*Committee Opinion* 700, 2017). La forma de calendario del Ministério da Saúde (+7 días, −3 meses; *Cadernos de Atenção Básica* 32, 2012) puede diferir hasta 3 días | DUM no posterior a la fecha de referencia y hasta 44s0d |
| `robinson_crl` | IG (días) = 8,052 × √(1,037 × CCN mm) + 23,73, redondeada al día | Robinson y Fleming, *Br J Obstet Gynaecol* 1975;82:702–710, con la corrección de 1,037 de la BMUS (Loughna et al., *Ultrasound* 2009;17:161–167) | CCN 10–84 mm (7s1d–14s1d; el tope de 84 mm es el de BMUS y NICE NG201; el mínimo es una elección conservadora) |
| `hadlock_ga_bpd`, `_hc`, `_ac`, `_fl` | IG (semanas, medidas en cm): DBP 9,54 + 1,482·DBP + 0,1676·DBP²; CC 8,96 + 0,540·CC + 0,0003·CC³; CA 8,14 + 0,753·CA + 0,0036·CA²; CF 10,35 + 2,460·CF + 0,170·CF² | Hadlock, Deter, Harrist y Park, *Radiology* 1984;152:497–501 | Los milímetros enteros cuya IG cae en 14–42 semanas (población del estudio): DBP 24–101, CC 90–357, CA 76–380, CF 14–82 mm |
| `hadlock_ga_combined` | IG (semanas) = 10,85 + 0,060·CC·CF + 0,6700·DBP + 0,1680·CA | Hadlock et al., *Radiology* 1984;152:497–501 | Cada medida en su intervalo |
| `hadlock_efw` | log10(PFE g) = 1,3596 − 0,00386·CA·CF + 0,0064·CC + 0,00061·DBP·CA + 0,0424·CA + 0,174·CF (Hadlock IV) | Hadlock, Harrist, Sharman, Deter y Park, *Am J Obstet Gynecol* 1985;151:333–337 | Cada medida en su intervalo de IG de Hadlock |

### 2.4 Tablas de crecimiento de la OMS (spec 04, OD7)

Las calculadoras de Pediatria (`src/lib/clinical/calculators/who-growth/`) dan escore Z y percentil de peso/edad, comprimento-estatura/edad, IMC/edad y perímetro cefálico/edad, y la edad corregida del prematuro (`CalculatorId` `who_growth_for_age` y `corrected_age` en `calculator-registry.ts`; mismo `CalculatorResult` que las obstétricas). **Pendientes de validación clínica (Dra. Adalfa).**

| Tabla | Fuente | Archivo en el repositorio | Cobertura |
| :--- | :--- | :--- | :--- |
| *WHO Child Growth Standards* (2006) | Tablas expandidas de escore Z publicadas por la OMS (`cdn.who.int`, una por indicador y sexo; las URL exactas van dentro del JSON) | `who-child-growth-standards-2006.json` | 0 a 1856 días, por día. Comprimento (acostado) hasta 730 días y estatura (de pie) desde 731 días. |
| *WHO Growth Reference 5–19 years* (2007) | Tablas expandidas de escore Z publicadas por la OMS | `who-growth-reference-2007.json` | 61 a 228 meses, por mes (peso/edad solo hasta 120 meses; sin perímetro cefálico). |

- **Qué se copia:** solo las columnas L, M y S, sin cambios. Cada JSON lleva el nombre de la tabla, la cita bibliográfica, las URL de origen y el aviso de atribución ("World Health Organization…"), que la interfaz debe mostrar junto a la curva (`WHO_GROWTH_TABLE_SOURCES`).
- **Verificación:** el test de tabla compara el cálculo con las columnas SD y P de las mismas tablas publicadas (valores que el código no lee) en las edades 0, 730, 731, 1826 y 1856 días, y 61, 64, 120 y 228 meses, para cada indicador y sexo.
- **Método (el de la OMS):** escore Z por LMS; en peso/edad e IMC/edad, LMS restringido más allá de ±3 DE; la referencia 5–19 se interpola linealmente entre meses (como WHO AnthroPlus, mes = 30,4375 días). Nada se extrapola: una edad fuera de la tabla o un valor a más de 4 DE de la mediana (el borde de las tablas publicadas) devuelve "fuera de rango". No se aplica el ajuste de ±0,7 cm por posición de medición.
- **Edad corregida:** edad cronológica − (40 semanas − IG al nacer); solo con IG al nacer < 37 semanas y hasta 730 días de edad cronológica. Antes de la edad equivalente a término (edad corregida negativa) se rechaza: las curvas de la OMS no aplican.
- **Licencia [OD7]:** las tablas son © Organización Mundial de la Salud. Antes de vender CuraDesk a terceros hay que verificar (o pedir) el permiso de la OMS para reproducirlas en software comercial.

### 2.5 Sistemas de clasificación del laudo de USG: TI-RADS, BI-RADS y O-RADS US (spec 04, D8)

Los tipos de exame de USG llevan sus clasificaciones como datos (`src/lib/clinical/ultrasound/definitions/`). Cada una sigue el sistema publicado por el **American College of Radiology (ACR)** en la versión indicada; los textos pt-BR (etiquetas, descripciones, recomendaciones) son una traducción resumida nuestra. **Pendiente de validación clínica (Dra. Adalfa):** puntos y umbrales de TI-RADS, categorías y recomendaciones de BI-RADS y O-RADS en pt-BR y las frases normales de los tres exames.

| Sistema | Fuente y versión | Exame (`key`) | Clase | Por lesión |
|---|---|---|---|---|
| **ACR TI-RADS** | Tessler FN et al., *ACR Thyroid Imaging, Reporting and Data System (TI-RADS): White Paper of the ACR TI-RADS Committee*, J Am Coll Radiol 2017;14:587-595 (tabla de puntos, niveles TR1–TR5, umbrales de PAAF y seguimiento, intervalos de seguimiento) | `thyroid` | `points` | Nódulo de lobo derecho, lobo izquierdo e istmo |
| **ACR BI-RADS** | *ACR BI-RADS® Manual v2025* (noviembre de 2025): categorías de evaluación final de la 5.ª edición (2013) con los dos cambios de v2025 (categoría 0 dividida en "avaliação adicional por imagem" y "comparação com exames anteriores"; nueva conducta de la categoría 6). Probabilidades de malignidad de la 5.ª edición | `breast` | `categorical` | Lesión de cada mama, más la evaluación final del exame |
| **ACR O-RADS US** | *O-RADS™ Ultrasound v2022 — Assessment Categories* y *Governing Concepts* (noviembre de 2022) | `adnexa` | `categorical` | Lesión de cada anexo |

- **TI-RADS por puntos:** el motor suma los puntos de composición, ecogenicidad, forma, margen y focos ecogénicos (estos últimos admiten varias opciones y se suman), con las reglas del ACR para lo no determinable (composición por calcificación: 2; ecogenicidad: 1; margen: 0). Umbrales: 0 → TR1, 2 → TR2, 3 → TR3, 4–6 → TR4, ≥ 7 → TR5. La tabla del ACR no define el total de 1 punto (el *white paper* dice que todo nódulo que no sea TR1 suma al menos 2); aquí queda en **TR1**.
- **TI-RADS espongiforme:** el ACR indica "no sumar puntos de las demás categorías" para el nódulo espongiforme. La opción corta la puntuación (`endsScoring`): un nódulo espongiforme suma 0 puntos y se propone TR1 sean cuales sean los demás descriptores, que dejan de ser obligatorios. Pendiente de validación clínica (Dra. Adalfa).
- **Estenosis carotídea (Doppler):** el motor propone el grado de la ACI a partir de los criterios del consenso SRU (Grant EG et al., *Radiology* 2003;229:340–346), con la VPS de la ACI como parámetro principal: > 230 cm/s → ≥ 70 %; 125–230 cm/s → 50–69 %; < 125 cm/s → < 50 % con placa visible o normal sin ella; sin flujo detectable → oclusión. La suboclusión nunca se propone. El médico confirma o cambia la categoría. Umbrales pendientes de validación clínica (Dra. Adalfa).
- **O-RADS US:** cada lesión se clasifica por separado y la conducta sigue a la de mayor puntuación (concepto rector 3). La categoría resume el riesgo (modelo IOTA) y la conducta de la tabla del ACR; los descriptores del léxico que llevan a cada puntuación los elige el médico. Se aplica solo a pacientes de sexo femenino.
- **Licencia:** TI-RADS, BI-RADS y O-RADS son marcas y publicaciones del ACR. Aquí se reproducen solo las categorías, los puntos y un resumen de la conducta, citando la fuente; antes de vender CuraDesk a terceros hay que verificar con el ACR que este uso no exige licencia.

---

### 2.6 Códigos de observación y LOINC (spec 04, OD3)

Los sinais vitais, los analitos de laboratorio, los antecedentes y las mediciones de USG usan un **catálogo propio** (`observation_codes`) con claves internas legibles (`HEMOGLOBIN`, `BP_SYSTOLIC`) y la columna `loinc` cuando existe un código LOINC equivalente (los 10 sinais vitais y los 43 analitos `LAB` de `src/lib/clinical/lab-observation-codes.ts`; las mediciones de USG y casi todos los antecedentes no lo tienen).

- **Qué se copia de LOINC:** solo el número de código (por ejemplo, `718-7` para la hemoglobina). Los nombres en pt-BR, las unidades (UCUM) y los rangos de referencia son nuestros.
- **Licencia:** LOINC es © Regenstrief Institute, Inc. y el LOINC Committee, de uso gratuito bajo la licencia publicada en `https://loinc.org/license/`, que pide el aviso de atribución en el software que lo distribuye: *"This material contains content from LOINC (http://loinc.org). LOINC is copyright © Regenstrief Institute, Inc. and the Logical Observation Identifiers Names and Codes (LOINC) Committee and is available at no cost under the license at http://loinc.org/license."* Antes de comercializar CuraDesk hay que confirmar que este aviso va en la documentación o en la pantalla "Sobre".
- **Rangos de referencia por defecto:** solo adultos, por sexo cuando difieren; **pendientes de validación clínica (Dra. Adalfa)**. El médico puede teclear el rango del laboratorio, que se guarda como instantánea en cada valor.

## 3. Cumplimiento Regulatorio en Brasil

### 3.1 Consejo Federal de Medicina (CFM) y Estándar SBIS-CFM

Referencias normativas: **Resolução CFM nº 1.821/2007** (y actualizaciones), **Lei nº 13.787/2018** (digitalización y guarda de prontuarios), **Resolução CFM nº 1.658/2002** (atestados) y **Manual de Certificação SBIS-CFM** (niveles **NGS1** y **NGS2**).

Requisitos obligatorios incorporados en CuraDesk:

1. **Guarda mínima de 20 años:**
   - Todo prontuario electrónico, evolución, *laudo*, receta y anexo se conserva por un mínimo de **20 (veinte) años** a partir del último registro asistencial del paciente.
   - Se prohíbe la eliminación física (`DELETE`) de registros clínicos.
2. **Inmutabilidad de registros finalizados:**
   - Mientras la consulta está `Em Atendimento`, el registro permanece en borrador (`rascunho`) editable solo por su autor.
   - Al **finalizar/cerrar** la atención, el registro queda **inmutable** (sellado con marca de tiempo UTC/Bahia, hash criptográfico de integridad y datos del profesional).
   - **Rectificaciones:** Si el profesional necesita corregir o añadir información posterior, el sistema crea un **Adendo / Nota Complementar** vinculado al registro original, conservando intacto el texto previo y registrando fecha, hora, autor y motivo.
3. **Identificación profesional obligatoria:**
   - Cada profesional registra su consejo, número y UF (ej. `CRM-BA 12345`) y, cuando corresponda, su **RQE** (*Registro de Qualificação de Especialista*).
   - Todos los documentos emitidos (recetas, *atestados*, *laudos*) imprimen automáticamente nombre completo, especialidad, `CRM-BA`, `RQE`, `CBO` y datos de la clínica (`CNES`, dirección y teléfono).
4. **Regla de CID-10 en Atestados Médicos:**
   - Por **Resolução CFM nº 1.658/2002**, el código **CID-10** solo puede imprimirse en un *atestado médico* mediante **autorización expresa del paciente** (checkbox explícito al emitir el documento, registrado en auditoría).
5. **Hoja de ruta SBIS-CFM (NGS1 → NGS2):**
   - **MVP (alineado a principios NGS1):** Autenticación individual segura, RBAC estricto, inmutabilidad con hash, *trilha de auditoria*, cifrado en tránsito/reposo y política de backups verificados.
   - **Fase 2 (NGS2):** Firma digital con certificado **ICP-Brasil** (A1/A3 o firma en nube como BirdID/Vidaas) para validez jurídica plena sin impresión en papel.

#### 3.1.1 Receitas de controle especial (Portaria SVS/MS nº 344/1998)

Cada medicamento del catálogo declara su clasificación (`controlled`: lista, impreso exigido y DCB) en `src/lib/catalogs/controlled-substances.ts`, y un test fija esa tabla. La política de emisión de receta (`src/lib/documents/prescription-issuance-policy.ts`) aplica las reglas en el servidor antes de la seguridad clínica:

- **Clasificación del ítem.** Por `catalogId` (solo si el texto sigue siendo el nombre del catálogo), por nombre exacto del catálogo o por una DCB controlada conocida dentro del texto, con límites de palabra. Gana la clasificación más estricta. Un nombre comercial ("Rivotril") no es una DCB: queda sin clasificar y la interfaz avisa "Medicamento fora do catálogo". Cada ítem emitido guarda una instantánea de su clasificación.
- **Impresión.** El sistema solo imprime el *Receituário de Controle Especial* en 2 vias ("1ª via – Retenção da Farmácia ou Drogaria" y "2ª via – Orientação ao Paciente"), con la identificación del emitente (nombre, CRM/UF, dirección y teléfono de la clínica), el nombre y la dirección completa del paciente, la cantidad en números y por extenso, los recuadros de comprador y proveedor y la validez de 30 días.
- **Bloqueo.** Toda forma exigida que no sea la RCE (Notificação de Receita A, B o B2, retinoides, talidomida o receituario propio) responde 422 `CONTROLLED_PRESCRIPTION_FORM_REQUIRED`, se audita como `CONTROLLED_PRESCRIPTION_BLOCKED` (solo lista e impreso) y ofrece "Registrar medicação prescrita em talonário".
- **Categoría derivada.** El servidor deriva `SIMPLE`, `ANTIMICROBIAL` o `CONTROLLED_SPECIAL` de los ítems. Rechaza un antimicrobiano o un controlado emitidos con otra categoría (`PRESCRIPTION_CATEGORY_MISMATCH`) y las mezclas (`PRESCRIPTION_CATEGORY_MIXED`, con los grupos para que el cliente separe las recetas). El médico sí puede marcar como antimicrobiano un medicamento fuera del catálogo.
- **Emisión agrupada (spec 03, D9).** La interfaz ya no pide separar las recetas: `groupPrescriptionItems` (`src/lib/documents/prescription-grouping.ts`, compartida por cliente y servidor) pone los ítems C1/C5 en su propia RCE y el resto en una receta simple o de antimicrobianos, y `POST /api/v1/documents/prescriptions` emite todas en una transacción. Las reglas anteriores se aplican a cada grupo; los ítems bloqueados se muestran en línea con "Registrar medicação prescrita em talonário" y, si llegan al servidor, bloquean la emisión entera.
- **Datos obligatorios de la RCE.** Dirección completa del paciente (logradouro, número, bairro, cidade, UF), teléfono de la clínica, cantidad y duración de cada ítem (`CONTROLLED_PRESCRIPTION_INCOMPLETE`, con lo que falta).

**Reglas conservadoras pendientes de validación clínica** (decisión de Alejandro del 2026-12-10, a validar con la Dra. Adalfa). Se localizan en el código buscando "pending clinical validation":

1. Tramadol y paracetamol + codeína (A2): se bloquean como Notificação de Receita A hasta confirmar si el adendo permite la RCE.
2. Zolpidem (B1): se bloquea como Notificação de Receita B en todas las dosis.
3. Una RCE lleva solo ítems C1/C5 y nunca se mezcla con otros medicamentos.
4. Más de 60 días de tratamiento bloquea la emisión (`CONTROLLED_TREATMENT_LIMIT_EXCEEDED`), también para los antiepilépticos (pregabalina, gabapentina). Una duración sin número de días, semanas o meses ("Uso contínuo") no se acepta en una RCE.
5. La lista de DCB controladas fuera del catálogo (otros antidepresivos y antipsicóticos C1, anabolizantes C5, benzodiacepinas B1, sibutramina B2, opioides A1, metilfenidato A3, retinoides C2 y talidomida C3). Por ejemplo, una isotretinoína tópica también se bloquea.
6. Una receta sin ítems cuyo texto libre nombra una sustancia controlada se bloquea o exige ítems estructurados.

---

### 3.2 Consejo Federal y Regional de Psicología (CFP / CRP-03 Bahia)

Referencias normativas: **Resolução CFP nº 01/2009** (modificada por **Resolução CFP nº 05/2010**), **Resolução CFP nº 06/2019** (elaboración de documentos psicológicos) y **Código de Ética Profissional do Psicólogo**.

Requisitos obligatorios incorporados en CuraDesk:

1. **Aislamiento estricto del Prontuário Psicológico:**
   - Los registros psicológicos se almacenan en tablas/alcances dedicados y segregados del prontuario médico general.
   - **Control de acceso exclusivo:** Únicamente profesionales con perfil de Psicología y registro **CRP** activo (ej. `CRP-03/XXXXX` en Bahia) pueden acceder a las notas detalladas de sesiones psicológicas.
   - **Restricción intra-psicología:** Por defecto, el acceso a notas de sesión (*registro documental*) se restringe al psicólogo titular del acompañamiento, salvo transferencia formal de cuidado (*transferência de prontuário*) documentada.
   - **Bloqueo total a otros roles:** Ni médicos de otras especialidades (*Clínica Geral*, *Alergologia*, *Ultrassonografia*) ni secretarias ni administradores de TI pueden leer el contenido de las sesiones psicológicas desde la aplicación.
2. **Síntesis Multiprofesional Opcional (*Síntese Multiprofissional*):**
   - Conforme al Art. 1º de la **Resolução CFP nº 01/2009**, en clínicas multiprofesionales el prontuario compartido solo debe contener la información **estrictamente necesaria** para la atención integral.
   - El psicólogo dispone de un campo separado y **voluntario** (*Síntese Multiprofissional*) donde puede compartir una nota breve y no invasiva visible para el equipo médico (ej.: *"Paciente en acompañamiento psicológico semanal; adherencia adecuada"*), sin exponer nunca el contenido íntimo de la psicoterapia.
3. **Documentos psicológicos (Res. CFP nº 06/2019):**
   - Soporte para emisión de documentos con la nomenclatura oficial del CFP (*Declaração*, *Atestado Psicológico*, *Relatório Psicológico*), incluyendo automáticamente el número `CRP-03` del profesional.
4. **Retención:**
   - Aunque la normativa CFP exige un mínimo de 5 años, CuraDesk aplica la política institucional de **20 años** con las mismas garantías de cifrado e inmutabilidad.

---

### 3.3 Ley General de Protección de Datos — LGPD (Lei nº 13.709/2018)

Los datos de salud están clasificados en el **Art. 5º, inciso II** de la LGPD como **dados pessoais sensíveis**, sujetos al régimen estricto del **Art. 11**.

| Principio / Requisito LGPD | Implementación en CuraDesk |
| :--- | :--- |
| **Bases Legales (Art. 11, II)** | • **Tutela da saúde (Art. 11, II, *f*):** Tratamiento de datos clínicos exclusivamente por profesionales de salud y servicios de salud.<br>• **Cumprimento de obrigação legal ou regulatória (Art. 11, II, *a*):** Conservación de prontuarios durante 20 años (Ley 13.787/2018, CFM, CFP).<br>• **Proteção da vida (Art. 11, II, *e*):** Acceso a alergias y contacto de emergencia ante urgencias.<br>• **Consentimento específico (Art. 11, I):** Solicitado únicamente para usos opcionales no asistenciales (ej. recordatorios por WhatsApp o envío de *laudos* por e-mail). |
| **Minimización y Necesidad (Art. 6º, III)** | Principio de menor privilegio: la secretaría accede solo a datos catastrales, agenda y estado de fila; jamás visualiza evoluciones SOAP, diagnósticos CID-10, *laudos* ni notas psicológicas. |
| **Seguridad y Cifrado (Art. 46)** | • **En tránsito:** TLS 1.2 / TLS 1.3 obligatorio en todas las conexiones HTTP y SSE.<br>• **En reposo:** Cifrado AES-256 en base de datos, volúmenes de almacenamiento de anexos (imágenes/PDF de ultrasonido) y copias de seguridad.<br>• **Cifrado a nivel de aplicación (recomendado para Psicología):** Capa adicional de cifrado en campo para notas privadas psicológicas. |
| **Trazabilidad y Auditoría (*Trilha de Auditoria*)** | Log inmutable (append-only) que registra `user_id`, `role`, `timestamp`, `ip_address`, `action` (`VIEW`, `CREATE`, `FINALIZE`, `ADDENDUM`, `PRINT`, `EXPORT`) y `resource_id` para todo acceso o operación sobre datos clínicos y catastrales. |
| **Derechos del Titular (Art. 18)** | • **Acceso y portabilidad / copia:** Función nativa para generar **Cópia Integral do Prontuário** (PDF + JSON estructurado) ante solicitud del paciente o representante legal (registrado en auditoría).<br>• **Rectificación:** Actualización de datos catastrales en recepción y corrección clínica únicamente vía *Adendo*.<br>• **Límite al derecho de eliminación:** En cumplimiento del Art. 16, I de la LGPD y la Ley 13.787/2018, los registros clínicos no se eliminan antes del plazo legal de 20 años; solo se revocan consentimientos opcionales (ej. mensajes de WhatsApp). |
| **Gobernanza e Incidentes (Art. 48)** | Designación de un responsable interno (*Encarregado / DPO*) en la clínica y procedimiento documentado de respuesta ante incidentes con notificación a la **ANPD** y titulares cuando corresponda. |

---

## 4. Resumen de Decisiones de Cumplimiento para el Diseño Técnico

Estas reglas derivan directamente del marco brasileño y actúan como restricciones obligatorias para los documentos de Roles (`03`), Modelo de Datos (`06`) y Arquitectura (`07`):

1. **Sin borrado físico de datos clínicos:** Solo *soft-delete* para entidades administrativas no clínicas (ej. horarios cancelados) y nunca borrado de prontuarios finalizados.
2. **Segregación de Psicología a nivel de esquema y API:** Endpoints y permisos diferenciados para `psychology_records`, imposibles de consultar con un token de rol `DOCTOR` o `SECRETARY`.
3. **Soporte nativo de `Nome Social`:** Toda consulta de paciente y evento de tiempo real devuelve `social_name` junto a `full_name`, priorizando `social_name` en la interfaz de usuario.
4. **Validadores brasileños en backend y frontend:** Validación algorítmica de `CPF`, `CNS`, `CEP`, `CRM`, `CRP`, `CBO` y `CNES`.
5. **Auditoría obligatoria de lectura clínica:** No solo las escrituras, sino también las lecturas y descargas de prontuario generan evento en `audit_logs`.
