# Nota de cobertura — Documentos LGPD para el piloto en Clínica Chang

> **Borrador, no es asesoría jurídica.** Los documentos de esta carpeta son minutas técnicas redactadas a partir del código y la documentación del repositorio (primer bloque el 2026-12-13; plan de incidentes, ROPA, RIPD y política de retención el 2026-12-28). Deben pasar por un(a) abogado(a) brasileño(a) (OAB) con experiencia en protección de datos y derecho sanitario antes de usarse con pacientes, clínicas o usuarios.

## 1. Qué es cada documento

| Archivo | Para qué sirve | Quién lo firma o lo ve |
| :-- | :-- | :-- |
| [`aviso-de-privacidade-paciente.md`](./aviso-de-privacidade-paciente.md) | Cumple el deber de información del art. 9 LGPD: qué datos, para qué, con qué base legal (art. 11 II *f*, *a*, *e*), plazos, compartición, derechos del art. 18 y cómo ejercerlos. Lo publica **cada clínica** (controladora). | Pacientes: enlace en `/cadastro`, `/termo`, `/documento`, cartel/QR en recepción |
| [`termo-de-consentimento-cadastro.md`](./termo-de-consentimento-cadastro.md) | Sustituye la casilla actual del pre-cadastro: **ciencia** obligatoria del aviso + **consentimientos opcionales** separados. | Paciente o responsable al registrarse |
| [`termos-de-uso-plataforma.md`](./termos-de-uso-plataforma.md) | Reglas de uso de la cuenta para secretarias, médicos, psicólogos y administradores; sigilo; tratamiento de los datos del propio usuario. | Cada usuario, aceptación en el primer login |
| [`contrato-de-operador-dpa.md`](./contrato-de-operador-dpa.md) | Contrato art. 39 entre CuraDesk (operador) y la clínica (controladora): instrucciones, seguridad real (Anexo II), suboperadores (Anexo III), incidentes, auditoría, devolución y borrado. | CuraDesk y cada clínica, anexo al contrato comercial |
| [`plano-de-resposta-a-incidentes.md`](./plano-de-resposta-a-incidentes.md) | Plan y runbook de respuesta a incidentes (art. 48 LGPD, Res. CD/ANPD nº 15/2024): detección, severidad, contención técnica en el stack real, aviso al controlador en 24 h, plantillas ANPD/titulares y registro interno de 5 años. | Equipo técnico y Encarregado de CuraDesk; referencia operativa para las clínicas |
| [`registro-de-operacoes-art37.md`](./registro-de-operacoes-art37.md) | Inventario de las operaciones de tratamiento del operador (ROPA, art. 37 LGPD): tablas reales, categorías de datos, bases legales, retención, controles técnicos y suboperadores. | Encarregado de CuraDesk, clínicas controladoras y eventual fiscalización de la ANPD |
| [`ripd-curadesk.md`](./ripd-curadesk.md) | Relatório de Impacto à Proteção de Dados Pessoais (RIPD, art. 38 LGPD): análisis de alto riesgo (salud, psicología, menores, SaaS multiclínica, R2), matriz de riesgos, mitigaciones reales y plan de acción residual. | Encarregado de CuraDesk y clínicas controladoras (base técnica para su RIPD) |
| [`politica-de-retencao-e-descarte.md`](./politica-de-retencao-e-descarte.md) | Matriz de plazos de guarda y descarte (prontuario 20 años, psicología 5/20 años, `audit_logs`, enlaces públicos / Marco Civil, financiero 5 años, backups) distinguiendo lo ya automatizado de lo pendiente. | Equipo técnico y Encarregado de CuraDesk; referencia para las clínicas y auditorías |

## 2. Consentimiento vs. otras bases legales

| Tratamiento | Base legal propuesta | ¿Consentimiento? |
| :-- | :-- | :-- |
| Cadastro, agenda, fila, check-in, llamada en la TV | Art. 7 V + art. 11 II *f* (tutela da saúde) | **No** |
| Prontuario, recetas, atestados, laudos, anexos | Art. 11 II *f* | **No** |
| Guardar el prontuario 20 años, trilha de auditoría | Art. 11 II *a* (obligación legal/regulatoria) | **No** |
| Alergias y contacto de emergencia en urgencia | Art. 11 II *e* (protección de la vida) | **No** |
| Envío **manual** por WhatsApp de enlaces de pre-cadastro/termo/documento al propio paciente | Art. 11 II *f* / art. 7 V (necesario al atendimento) — **confirmar con el abogado** | Probablemente no |
| Recordatorios **automáticos** y mensajes de relación (WhatsApp/SMS/e-mail) — cuando existan | Art. 11 I / art. 7 I | **Sí**, específico y revocable |
| Uso de imagen para divulgación/enseñanza | Art. 11 I + derecho de imagen (CC art. 20) | **Sí**, término propio |
| CID-10 impreso en atestado | Res. CFM 1.658/2002 | Ya existe autorización en la emisión |
| TCLE de procedimientos (prick test, inmunoterapia…) | Consentimiento **ético-médico**, no base LGPD | Ya existe (`/termo`) |
| Datos de menores | Art. 14 + Enunciado CD/ANPD nº 1/2023 (cualquier base de los arts. 7/11 en su mejor interés) | No requiere consentimiento parental para el atendimento — confirmar |

**Hallazgo importante:** la casilla actual del pre-cadastro (`src/components/public/onboarding-form.tsx`) pide "Autorizo o tratamento dos meus dados pessoais e de saúde…" como **consentimiento obligatorio** para enviar. Tiene tres problemas: (1) presenta como consentimiento algo que no lo requiere, y un consentimiento revocable sobre el prontuario genera una expectativa de borrado que no se puede cumplir; (2) condiciona el servicio al consentimiento (art. 8 y 9 §3); (3) **no se guarda**: `onboarding-service.ts` valida `lgpdConsent: true` y lo descarta, así que no hay prueba (art. 8 §2, la carga de la prueba es del controlador). El cadastro hecho en recepción no tiene ningún registro equivalente.

## 3. Decisiones que debes tomar

1. **Dónde viven las copias externas (la más importante).** Cloudflare R2 no tiene región en Brasil y su DPA (v6.4, abril 2026) **no incluye las cláusulas-padrão de la ANPD** (Res. CD/ANPD 19/2024, plazo de adopción vencido el 23/08/2025); solo cláusulas UE/UK/Suiza. El cifrado GPG previo es una buena salvaguarda técnica, pero la LGPD no excluye los datos cifrados, así que el art. 33 sigue aplicando. Opciones: (a) firmar con Cloudflare las cláusulas ANPD (difícil con un proveedor grande); (b) usar un bucket en Brasil (p. ej. AWS S3 `sa-east-1`, que ya contempla `docs/07`, u otro proveedor nacional compatible con S3 y `rclone`); (c) defender R2 con el abogado. Mi recomendación técnica es (b): evita el art. 33 y `docker/backup.sh` ya funciona con cualquier S3.
2. **Ubicación del VPS de Hostinger.** `docs/09` no la indica (`srv1936221.hstgr.cloud`). Hostinger ofrece São Paulo; si el VPS está en otro país, la producción entera es transferencia internacional. Confírmalo en hPanel y, si no está en Brasil, valora migrar antes de cargar pacientes reales. Anota también qué entidad de Hostinger factura.
3. **Identidad jurídica de CuraDesk**: `[RAZÃO SOCIAL]`, `[CNPJ]`, dirección, si será agente de pequeño porte (Res. CD/ANPD 2/2022 — ojo: no aplica a tratamiento de alto riesgo, y datos de salud de muchos pacientes pueden serlo).
4. **Encarregados**: el de CuraDesk (puedes ser tú; Res. CD/ANPD 18/2024 exige acto formal de designación y publicar identidad y contacto) y el de Clínica Chang (decisión de la clínica; puede ser la Dra. Adalfa o un DPO externo).
5. **Plazos y números**: aviso al controlador de incidentes (propuesto 24 h), preaviso de suboperadores (30 días), modo solo lectura tras el fin del contrato (90 días), plazo de entrega de la exportación (30 días), ciclo de expiración de backups tras la rescisión (choca con la retención de 20 años configurada en el bucket: hay que decidir si el bucket es por clínica).
6. **Foro** (Salvador/BA u otro), precios y límite de responsabilidad (van en el contrato comercial, no en estos documentos).
7. **Configuración de la TV** y del **dictado por voz**: movidos a ajustes por clínica en `clinics` (`tv_show_full_names_enabled` y `voice_dictation_enabled`, `false` por defecto, migración `0072`, implementados el 2026-12-28 en el ticket 10), editables en Configurações con aviso de riesgo LGPD y auditoría. Mantenerlos desactivados para el piloto.

## 4. Qué debe revisar el abogado

- Las bases legales de la tabla de la sección 2, en especial el envío manual de enlaces por WhatsApp y el art. 7 V para el cadastro.
- **Plazo de guarda**: la Lei 13.787/2018 art. 6 permite eliminar tras 20 años desde el último registro (incluye los electrónicos, §5), pero la Res. CFM 1.821/2007 art. 7 habla de **guarda permanente** para los prontuarios electrónicos. El aviso dice "mínimo 20 anos"; confirmar la redacción. Psicología: Res. CFP 01/2009 exige mínimo 5 años; la plataforma aplica 20.
- Plazos de la Res. CD/ANPD 15/2024 (3 días hábiles para ANPD y titulares, complemento en 20 días hábiles, registro de incidentes por 5 años) y si la clínica puede contarlos en doble como pequeño porte.
- Mecanismo del art. 33 para R2 (si se mantiene).
- Plazos de los registros de acceso (Marco Civil art. 15: 6 meses para proveedores de aplicación) y de datos fiscales.
- Validez de la finalización en la plataforma frente a firma ICP-Brasil (Lei 14.063/2020, MP 2.200-2/2001) y de la firma dibujada del TCLE como firma electrónica simple.
- Cláusulas de responsabilidad, CDC (si la clínica pequeña se considera consumidora) y art. 42 LGPD.
- Si hace falta **RIPD** (relatório de impacto, art. 38) antes del piloto: con datos de salud y psicología, es muy recomendable.

## 5. Tickets propuestos (1–6, 10 y 14 implementados; 11–13 en borrador; 7–9 pendientes)

1. **Ciencia + consentimientos persistidos en el pre-cadastro.** Sustituir la casilla `lgpdConsent` por la Parte A (ciencia, con enlace al aviso) y la Parte B (opcionales, desmarcados). Nueva tabla `patient_privacy_acknowledgements` / `patient_consents` (tipo, versión del texto, `granted`/`revoked`, `granted_at`, canal, actor, IP), append-only y con auditoría. Ajustar textos en `onboarding-form.tsx`, `onboarding-model.ts`, `onboarding-service.ts`. **Implementado 2026-12-16, commit b9c17eb**: tabla única `patient_privacy_records` (migración `0070`, `docs/06`), versión de texto `0.1-2026-12-16`; los pacientes anteriores quedan "Sem registro".
2. **Ciencia y consentimientos en el cadastro de recepción** (ficha del paciente): mismos registros con actor = secretaria; mostrar el estado de cada consentimiento en la ficha y permitir revocar. **Implementado 2026-12-16, commit b9c17eb**: botón "Privacidade" en Recepção › Pacientes; revocar añade una fila, nunca edita.
3. **Publicar el aviso de privacidad por clínica**: ruta pública `/privacidade/[clinicSlug]` (o texto por clínica en Configurações) y enlace en el pie de `PublicPageShell` (`/cadastro`, `/termo`, `/documento`), en el login y en los PDFs de documentos. **Implementado 2026-12-16, commit b9c17eb**: `/privacidade/[clinicSlug]` y un índice `/privacidade` (el login no tiene clínica, enlaza al índice); el pie de los PDFs imprime la URL con `CANONICAL_HOST` o "disponível na recepção". El texto publicado sigue siendo el borrador (versión 0.1) hasta la revisión del abogado.
4. **Datos del encarregado por clínica** en Configurações (nombre, e-mail, teléfono) para rellenar el aviso y los PDFs. **Implementado 2026-12-16, commit b9c17eb**: si están vacíos, el aviso muestra el contacto de la clínica.
5. **Flujo de solicitudes de titulares**: registro de la solicitud (tipo de derecho art. 18, fecha, identificación verificada, plazo de 15 días, respuesta), bandeja en Administração y auditoría. La copia íntegra en PDF ya existe; añadir exportación estructurada (JSON) para portabilidad y una "declaração completa" (art. 19 II). **Implementado 2026-12-28**: tabla `data_subject_requests` (migración `0073`, RLS + trigger bloqueando `DELETE`/`TRUNCATE`), servicio y APIs `ADMIN`-only (`/api/v1/admin/privacy-requests` y `[id]`), bandeja `/admin/privacidade` con alertas de plazo de 15 días y verificación de identidad obligatoria al cerrar, PDF administrativo "Declaração Completa" Art. 19 II (`GET /api/v1/patients/[id]/privacy-declaration`, `ADMIN` y `DOCTOR` con CRM activo, cero contenido clínico/psicológico) y exportación estructurada JSON para portabilidad (`GET /api/v1/patients/[id]/export?format=json`, `schemaVersion: "1.0"`, RBAC exclusivo de `DOCTOR` con CRM activo y exclusión total de psicología).
6. **Aceptación de los Termos de Uso** en el primer login y cuando cambie la versión (tabla `user_terms_acceptances`). **Implementado 2026-12-28**: tabla global append-only `user_terms_acceptances` (migración `0074`, trigger bloqueando `UPDATE`/`DELETE`/`TRUNCATE`), contenido versionado en `src/lib/privacy/platform-terms-content.ts` (versión `0.1-2026-12-28`, borrador a la espera de revisión jurídica), compuerta de sesión `TERMS_ACCEPTANCE_REQUIRED` en orden `trocar-senha` → `aceitar-termos` → `selecionar-clinica` → `configurar-mfa` (`403` en APIs, redirección a `/aceitar-termos` en páginas), endpoint `POST /api/auth/terms-acceptance` con auditoría de plataforma `USER_TERMS_ACCEPTED` sin PII, y seeds/rehearsal precargados.
7. **Exportación completa por clínica** (CLI de operador): volcado de las filas de una clínica, PDFs, anexos, TCLEs y auditoría; psicología descifrada solo hacia el psicólogo titular o cifrada con la clave aparte. Requisito de la cláusula 10 del DPA. Y su contraparte: **borrado verificable de una clínica** con declaración.
8. **Backups**: activar la réplica externa (ya obligatoria según `docs/11`) en un destino en Brasil o con cláusulas ANPD; **cifrar también las copias locales**; decidir bucket/prefijo por clínica para poder cumplir la devolución y el borrado.
9. **Cifrado del disco del VPS** (o al menos de los volúmenes de PostgreSQL y anexos) y documentar quién tiene acceso root.
10. **Flags por clínica**: mover `TV_SHOW_FULL_NAMES` y `VOICE_DICTATION_ENABLED` a ajustes por clínica, auditados, con aviso del riesgo al activarlos. **Implementado 2026-12-28**: columnas `tv_show_full_names_enabled` y `voice_dictation_enabled` (`DEFAULT false`, migración `0072`) en `clinics`, toggles con avisos de riesgo LGPD en Configurações, auditoría `CLINIC_SETTINGS_UPDATED` con cambios de bandera sin PII, `painel-service` leyendo la clínica activa y `FeatureFlagsProvider` movido a `AppShell`; variables globales retiradas de `.env.example` y `docker-compose.coolify.yml`.
11. **Plan de respuesta a incidentes** en `docs/legal/` (runbook: detección, contención, aviso al controlador en 24 h, plantilla de comunicación ANPD/titulares, registro de 5 años). **Borrador redactado 2026-12-28**: [`plano-de-resposta-a-incidentes.md`](./plano-de-resposta-a-incidentes.md) (pendiente de revisión jurídica OAB y rellenar contactos/confirmar `fail2ban` en el VPS).
12. **Registro de operaciones (art. 37) y RIPD** del CuraDesk como documentos en `docs/legal/`. **Borrador redactado 2026-12-28**: [`registro-de-operacoes-art37.md`](./registro-de-operacoes-art37.md) y [`ripd-curadesk.md`](./ripd-curadesk.md) (pendientes de revisión jurídica OAB, confirmación del datacenter Hostinger y cierre de riesgos residuales de los tickets 7–9 y R2).
13. **Política de retención de `audit_logs` y de registros de acceso** a enlaces públicos. **Borrador redactado 2026-12-28**: [`politica-de-retencao-e-descarte.md`](./politica-de-retencao-e-descarte.md) (matriz completa por tabla/volumen, diferenciando controles ya automatizados de tareas de poda/particionamiento pendientes; pendiente de revisión OAB/contable).
14. **MFA obligatorio para `DOCTOR`** (pendiente en `docs/11`): refuerza el Anexo II del DPA. **Implementado 2026-12-28**: `DOCTOR` añadido a `MFA_REQUIRED_ROLES` (`ADMIN`, `PSYCHOLOGIST`, `DOCTOR`); solo `SECRETARY` queda con MFA opcional.

## 6. Hechos verificados en el repositorio

- Multi-tenant con RLS forzada (`FORCE ROW LEVEL SECURITY`), papel de aplicación restringido `clinica_chang_app` y guarda fail-closed en arranque y `/api/health` (`docs/07`, `docs/09`, `wiki/compliance/brazil-healthcare-invariants.md`).
- Psicología cifrada AES-256-GCM en aplicación (`src/lib/psychology/crypto.ts`, `PSYCHOLOGY_ENCRYPTION_KEY`, soporte de lectura de claves retiradas vía `PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS`; sin rascunhos locales en navegador).
- MFA TOTP obligatorio para `ADMIN`, `PSYCHOLOGIST` y `DOCTOR` (opcional para `SECRETARY`); Argon2id; inactividad 30/15 min, 12 h absoluta (`docs/07` §seguridad).
- Controles LGPD en base de datos y aplicación: `patient_privacy_records` (ciencia y consentimientos append-only, migración `0070`), `clinics.dpo_*` y aviso público `/privacidade/[clinicSlug]`, banderas LGPD por clínica `tv_show_full_names_enabled` y `voice_dictation_enabled` (`false` por defecto, migración `0072`), bandeja de solicitudes Art. 18 `data_subject_requests` + Declaração Completa Art. 19 II + exportación JSON (`schemaVersion: "1.0"`, migración `0073`) y aceptación obligatoria append-only de Termos de Uso en `user_terms_acceptances` (migración `0074`).
- Borradores locales en el navegador (`src/lib/client/local-draft/`): solo para prontuário **médico** (nunca psicología) cuando falla el guardado, cifrados en IndexedDB con AES-256-GCM y clave no extraíble por `(userId, clinicId)`, TTL 24 h y borrado total al cerrar sesión.
- Backups: diarios locales 30 días **sin cifrar**; réplica externa cifrada GPG/AES-256 + `rclone` a **Cloudflare R2 activa desde 2026-12-13** (`docs/09` §5, `docs/13`; pendiente validación jurídica del art. 33 para R2 o traslado a bucket en Brasil, y cifrado de las copias locales).
- Enlaces: pre-cadastro (24 h por defecto, máx. 7 días) y TCLE 24 h; documentos 72 h por defecto, máximo 30 días, últimos 4 dígitos del CPF, 5 intentos (`src/lib/documents/share-service.ts`, `src/lib/consents/consent-issuance.ts`).
- WhatsApp: solo enlaces `wa.me` que abre la recepción (`src/lib/client/patient-messages.ts`); no hay integración.
- **No hay uso de Claude/Anthropic ni de ninguna IA** en `src/` ni en `package.json`; por eso Anthropic no figura como suboperador.
- Terceros reales: ViaCEP (solo el CEP, desde el servidor) y el reconocimiento de voz del navegador si se activa el dictado.
- `docs/07` describe una arquitectura objetivo en AWS (S3 `sa-east-1`, KMS) que **no** es la que está desplegada; los documentos reflejan Hostinger + volúmenes locales.

## 7. Fuentes consultadas

- LGPD, Lei nº 13.709/2018 (texto compilado): <https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm>
- Lei nº 13.787/2018 (art. 6, 20 años): <https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13787.htm>
- Resolução CD/ANPD nº 15/2024 (incidentes): <https://www.normasbrasil.com.br/norma/resolucao-15-2024_458235.html>, <https://www.mattosfilho.com.br/unico/regulamento-incidente-seguranca/>, <https://iapp.org/news/a/anpd-s-regulation-on-security-incidents>
- Resolução CD/ANPD nº 19/2024 (transferencia internacional): <https://www.mayerbrown.com/pt/insights/publications/2025/08/end-of-grace-period-implementation-of-brazils-standard-contractual-clauses-in-international-transfers-of-personal-data>, <https://www.gov.br/anpd/pt-br/assuntos/assuntos-internacionais/international-affairs>
- Resolução CD/ANPD nº 18/2024 (encarregado): <https://www.mattosfilho.com.br/unico/anpd-resolucao-encarregado/>, <https://insightplus.bakermckenzie.com/bm/data-technology/brazil-anpd-publishes-regulation-on-the-requirements-for-appointment-of-the-person-in-charge-encarregado>
- Resolução CD/ANPD nº 2/2022 (pequeño porte, art. 3 I): <https://www.normasbrasil.com.br/norma/resolucao-2-2022_426801.html>
- Resolução CFM nº 1.821/2007 (arts. 7 y 8): <https://sistemas.cfm.org.br/normas/arquivos/resolucoes/BR/2007/1821_2007.pdf>
- Resolução CFP nº 01/2009 (art. 4 §1, 5 años): <https://www.legisweb.com.br/legislacao/?id=112145>
- Cloudflare DPA (v6.4, sin cláusulas ANPD): <https://www.cloudflare.com/cloudflare-customer-dpa/>
- Hostinger, datacenter en Brasil: <https://www.hostinger.com/pt/tutoriais/novo-data-center-no-brasil/>, <https://support.hostinger.com/en/articles/1583267-where-are-your-servers-located>

No verifiqué en fuente primaria el Enunciado CD/ANPD nº 1/2023 (datos de niños y adolescentes) ni el art. 10 de la Res. 15/2024 (registro por 5 años): que el abogado lo confirme.


## Decisión registrada (2026-12-13)

Alejandro eligió Cloudflare R2 para la réplica externa de las copias, conociendo la advertencia del art. 33 (sin región en Brasil). Las copias se cifran con GPG antes de salir del servidor. El abogado debe validar esta transferencia internacional (cláusulas estándar de la ANPD, Res. CD/ANPD 19/2024) o recomendar el traslado a un bucket en São Paulo. El traslado solo exige cambiar las variables `RCLONE_CONFIG_OFFSITE_*` en Coolify.
