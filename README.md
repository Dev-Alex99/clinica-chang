# CuraDesk

**CuraDesk** es una plataforma multi-clínica de gestión clínica e historia clínica electrónica (*Prontuário Eletrônico do Paciente — PEP*) nacida para **Clínica Chang**, una clínica multidisciplinaria ubicada en **Bahia, Brasil**, que hoy es una de sus clínicas.

> **Misión del sistema:** Guiar a cada paciente con claridad y agilidad desde la recepción hasta el profesional adecuado, coordinando el recorrido clínico en tiempo real para secretarias, médicos y psicólogos.

---

## Resumen del Proyecto

- **Ubicación y contexto regulatorio:** Bahia, Brasil (alineado con **e-SUS APS / PEC / CadSUS**, **CFM**, **CFP/CRP-03** y **LGPD**).
- **Especialidades iniciales:** Medicina Geral (*Clínica Geral*), Psicologia, Alergia (*Alergologia/Imunologia*) y Ultrassom (*Ultrassonografia*), con arquitectura extensible para incorporar nuevas especialidades.
- **Perfil operativo:** Operación típica con 1 secretaria (diseñado para escalar a múltiples secretarias simultáneas) y de 3 a 10 profesionales de salud.
- **Foco del MVP:** Recepción y registro de pacientes (*Cadastro*), agenda médica, enrutamiento y fila de espera en tiempo real (*Encaminhamento / Fila de Espera*) y prontuario electrónico completo por especialidad.
- **Fuera de alcance inicial:** Pagos, cobros, facturación y convenios (*faturamento / pagamentos / TISS*) quedan explícitamente diferidos para una fase posterior, manteniendo ganchos limpios en el modelo de datos.

---

## Tabla de Contenidos

| Documento | Descripción |
| :--- | :--- |
| [01. Visión y Alcance](docs/01-vision-y-alcance.md) | Visión del producto, objetivos, perfil operativo de la clínica, alcance MVP vs. Fase 2, exclusiones explícitas y glosario bilingüe ES ↔ PT-BR. |
| [02. Estándares y Cumplimiento (Brasil)](docs/02-estandares-y-cumplimiento-br.md) | Alineación con e-SUS APS / PEC / CadSUS, codificaciones clínicas (SOAP, CID-10, CIAP-2, CBO, CNES) y requisitos legales (CFM, CFP/CRP y LGPD). |
| [03. Roles y Permisos](docs/03-roles-y-permisos.md) | Matriz de control de acceso (RBAC), perfiles de usuario (Recepción, Médicos, Psicólogos, Administración) y reglas de aislamiento de datos sensibles. |
| [04. Casos de Uso y Flujos](docs/04-casos-de-uso-y-flujos.md) | Flujos operativos de extremo a extremo: recepción, triaje/enrutamiento en tiempo real, consulta clínica, psicología, ultrasonografía y emisión de documentos. |
| [05. Pantallas y UX](docs/05-pantallas-y-ux.md) | Arquitectura de información, diseño de pantallas clave, interfaz en portugués brasileño (PT-BR) y consideraciones de usabilidad clínica. |
| [06. Modelo de Datos](docs/06-modelo-de-datos.md) | Entidades, relaciones, esquema de base de datos, inmutabilidad de prontuarios, auditoría y ganchos de extensibilidad. |
| [07. Arquitectura y API](docs/07-arquitectura-y-api.md) | Arquitectura técnica, stack tecnológico, comunicación en tiempo real, seguridad, cifrado y especificación de endpoints de la API. |
| [08. Plan de Desarrollo y Roadmap](docs/08-plan-de-desarrollo-y-roadmap.md) | Fases de entrega, hitos del MVP, estrategia de pruebas, despliegue y evolución hacia Fase 2+. |
| [10. Análisis Competitivo (MedX) y Hoja de Ruta (Fases 7–12)](docs/10-analisis-medx-y-hoja-de-ruta-competitiva.md) | Análisis comparativo de MEDX Care (`medx.med.br`) vs. Clínica Chang (`@2130c54`), matriz de 50 funcionalidades, hoja de ruta detallada de Fases 7–12 y matriz de priorización Esfuerzo × Impacto. |
| [11. Revisión Pre-Lanzamiento](docs/11-revision-pre-lanzamiento.md) | Hallazgos corregidos y pendientes antes de salir a producción. |
| [Estándares de Código](CODING_STANDARDS.md) | Convenciones de código, estilo, pruebas, manejo de errores y prácticas de desarrollo del repositorio. |

---

## Cómo Navegar Esta Documentación

- **Dirección clínica y producto:** Empieza por [01. Visión y Alcance](docs/01-vision-y-alcance.md) y [04. Casos de Uso y Flujos](docs/04-casos-de-uso-y-flujos.md) para validar que los procesos reflejan el día a día de la clínica.
- **Cumplimiento legal y auditoría médica/psicológica:** Revisa [02. Estándares y Cumplimiento (Brasil)](docs/02-estandares-y-cumplimiento-br.md) y [03. Roles y Permisos](docs/03-roles-y-permisos.md) para verificar garantías de LGPD, CFM y confidencialidad del prontuario psicológico (CFP/CRP).
- **Diseño y Frontend:** Consulta [05. Pantallas y UX](docs/05-pantallas-y-ux.md) junto con el glosario de términos PT-BR de [01. Visión y Alcance](docs/01-vision-y-alcance.md).
- **Backend, Datos e Infraestructura:** Revisa [06. Modelo de Datos](docs/06-modelo-de-datos.md), [07. Arquitectura y API](docs/07-arquitectura-y-api.md) y [CODING_STANDARDS.md](CODING_STANDARDS.md).
- **Planificación y ejecución:** Sigue el orden de entrega e hitos en [08. Plan de Desarrollo y Roadmap](docs/08-plan-de-desarrollo-y-roadmap.md).

> **Convención de idioma:** Toda la documentación de ingeniería y producto está redactada en **español** para el equipo de proyecto, preservando entre paréntesis o en tablas dedicadas la terminología oficial de salud e interfaz en **portugués brasileño (PT-BR)** que utilizarán los usuarios finales en Bahia.
