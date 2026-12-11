import { describe, expect, it } from "vitest";
import { normalizeSearchText } from "./br-clinical-catalogs";
import { CID_CIAP_CATALOG_PATH, loadCidCiapCatalog } from "./cid-ciap-catalog-file";

/**
 * Every search synonym of the CID-10 catalog, reviewed against the official description of its code
 * (ticket 21). Each row: the code, a term its official description must contain because it names
 * the concept the synonyms mean, and the synonyms. A synonym added to the catalog without a row
 * here fails, so each one is reviewed once. The terms come from the WHO ICD-10 (2019) category
 * titles and inclusion notes, not from the catalog. Synonyms the doctor still has to confirm are in
 * the clinical checklist (C2, C6).
 */
const REVIEWED: readonly (readonly [
  code: string,
  descriptionTerm: string,
  synonyms: readonly string[],
])[] = [
  ["A02.0", "salmonela", ["salmonella", "salmonelose"]],
  ["A08.4", "intestinal devida a virus", ["virose intestinal", "gastroenterite viral"]],
  ["A09", "gastroenterite de origem infecciosa", ["GECA", "gastroenterite aguda"]],
  ["A92.5", "Zika", ["Zika", "febre Zika"]],
  ["B00.9", "herpes", ["herpes simples"]],
  ["B08.4", "enterovirus com exantema", ["mão-pé-boca", "doença mão-pé-boca"]],
  ["B34.2", "coronavirus", ["COVID-19", "COVID", "coronavírus"]],
  ["B35.1", "unhas", ["onicomicose", "micose de unha"]],
  ["B35.3", "pes", ["pé de atleta", "frieira"]],
  ["B35.6", "cruris", ["tinha inguinocrural", "micose de virilha"]],
  ["B37.0", "Candida", ["candidíase oral", "sapinho"]],
  ["B76.0", "Ancilostomose", ["ancilostomíase", "amarelão"]],
  ["B80", "Oxiuriase", ["enterobíase", "oxiurose"]],
  ["D25.9", "Leiomioma do utero", ["mioma uterino", "mioma"]],
  ["D57.3", "falciforme", ["traço falciforme"]],
  ["E04.1", "uninodular", ["nódulo tireoidiano", "nódulo de tireoide"]],
  ["E05.0", "bocio difuso", ["doença de Graves"]],
  ["E05.9", "Tireotoxicose", ["hipertireoidismo"]],
  ["E06.3", "auto-imune", ["tireoidite de Hashimoto", "Hashimoto"]],
  ["E10", "insulino-dependente", ["diabetes tipo 1", "DM1"]],
  ["E10.9", "insulino-dependente - sem complicacoes", ["diabetes tipo 1", "DM1"]],
  ["E11", "nao-insulino-dependente", ["diabetes tipo 2", "DM2"]],
  ["E11.2", "complicacoes renais", ["diabetes tipo 2", "DM2", "nefropatia diabética"]],
  ["E11.3", "complicacoes oftalmicas", ["diabetes tipo 2", "DM2", "retinopatia diabética"]],
  ["E11.4", "complicacoes neurologicas", ["diabetes tipo 2", "DM2", "neuropatia diabética"]],
  ["E11.8", "nao-insulino-dependente", ["diabetes tipo 2", "DM2"]],
  ["E11.9", "nao-insulino-dependente - sem complicacoes", ["diabetes tipo 2", "DM2"]],
  [
    "E28.2",
    "ovario policistico",
    ["síndrome dos ovários policísticos", "SOP", "ovários policísticos"],
  ],
  ["E66.8", "obesidade", ["sobrepeso"]],
  ["E66.9", "obesidade", ["sobrepeso"]],
  ["E78.1", "Hipergliceridemia", ["hipertrigliceridemia", "triglicerídeos altos"]],
  ["E78.5", "Hiperlipidemia", ["dislipidemia", "colesterol alto"]],
  ["E86", "Deplecao de volume", ["desidratação"]],
  ["E87.6", "Hipopotassemia", ["hipocalemia"]],
  ["F32.9", "depressivo", ["depressão"]],
  ["F41.1", "Ansiedade generalizada", ["TAG", "ansiedade generalizada"]],
  ["F43.0", 'Reacao aguda ao "stress"', ["estresse agudo"]],
  ["F43.1", "pos-traumatico", ["TEPT", "estresse pós-traumático"]],
  ["F84.0", "Autismo", ["TEA", "transtorno do espectro autista", "autismo"]],
  ["F90.0", "atividade e da atencao", ["TDAH", "déficit de atenção"]],
  [
    "G45.9",
    "Isquemia cerebral transitoria",
    ["AIT", "ataque isquêmico transitório", "acidente vascular cerebral isquêmico transitório"],
  ],
  ["G51.0", "Paralisia de Bell", ["paralisia facial periférica"]],
  ["H00.0", "Hordeolo", ["terçol"]],
  ["H04.1", "glandula lacrimal", ["olho seco", "síndrome do olho seco"]],
  ["H81.1", "Vertigem paroxistica benigna", ["VPPB", "vertigem posicional paroxística benigna"]],
  ["H93.1", "Tinnitus", ["zumbido", "zumbido no ouvido"]],
  ["I10", "Hipertensao essencial", ["HAS", "hipertensão arterial sistêmica", "pressão alta"]],
  ["I21.9", "Infarto agudo do miocardio", ["IAM", "infarto agudo do miocárdio", "infarto"]],
  ["I50.0", "Insuficiencia cardiaca congestiva", ["ICC", "insuficiência cardíaca congestiva"]],
  ["I64", "Acidente vascular cerebral", ["AVC", "derrame", "acidente vascular cerebral"]],
  ["I80.2", "vasos profundos dos membros inferiores", ["TVP", "trombose venosa profunda"]],
  ["J06.9", "vias aereas superiores", ["IVAS", "infecção de vias aéreas superiores"]],
  ["J21.9", "Bronquiolite aguda", ["bronquiolite"]],
  ["J44.0", "obstrutiva cronica com infeccao respiratoria aguda", ["DPOC"]],
  ["J44.1", "obstrutiva cronica com exacerbacao aguda", ["DPOC exacerbada"]],
  ["J44.9", "obstrutiva cronica", ["DPOC"]],
  ["J45.9", "Asma", ["bronquite asmática"]],
  ["J47", "Bronquectasia", ["bronquiectasia"]],
  ["K21.0", "refluxo gastroesofagico com esofagite", ["DRGE", "refluxo"]],
  ["K21.9", "refluxo gastroesofagico sem esofagite", ["DRGE", "refluxo"]],
  ["K30", "Dispepsia", ["dispepsia funcional", "má digestão"]],
  ["K44.9", "Hernia diafragmatica", ["hérnia de hiato", "hérnia hiatal"]],
  ["K59.0", "Constipacao", ["constipação intestinal", "prisão de ventre", "intestino preso"]],
  [
    "K76.0",
    "Degeneracao gordurosa do figado",
    ["esteatose hepática", "gordura no fígado", "DHGNA"],
  ],
  ["K81.0", "Colecistite aguda", ["colecistite aguda"]],
  ["L20.8", "dermatites atopicas", ["eczema atópico"]],
  ["L30.9", "Dermatite", ["eczema"]],
  ["L50.3", "Urticaria dermatografica", ["dermografismo"]],
  ["L50.8", "urticarias", ["urticária crônica espontânea", "urticária crônica"]],
  ["L60.0", "Unha encravada", ["onicocriptose", "unha encravada"]],
  ["L72.0", "Cisto epidermico", ["cisto sebáceo"]],
  ["L73.9", "foliculares", ["foliculite"]],
  ["L74.3", "Miliaria", ["brotoeja"]],
  ["L81.1", "Cloasma", ["melasma"]],
  ["L89", "Ulcera de decubito", ["lesão por pressão", "escara"]],
  ["M16.9", "Coxartrose", ["artrose do quadril"]],
  ["M17.9", "Gonartrose", ["artrose do joelho"]],
  ["M20.1", "Hallux valgo", ["hallux valgus", "joanete"]],
  ["M22.4", "Condromalacia da rotula", ["condromalácia patelar"]],
  ["M25.5", "Dor articular", ["artralgia"]],
  ["M50.2", "disco cervical", ["hérnia de disco cervical", "hérnia cervical"]],
  ["M51.2", "deslocamentos discais intervertebrais", ["hérnia de disco lombar", "hérnia de disco"]],
  ["M54.4", "Lumbago com ciatica", ["lombociatalgia"]],
  ["M54.5", "Dor lombar baixa", ["lombalgia", "dor lombar"]],
  ["M72.2", "fascia plantar", ["fascite plantar"]],
  ["M77.9", "Entesopatia", ["tendinite"]],
  ["M85.8", "densidade e da estrutura osseas", ["osteopenia"]],
  ["N10", "tubulo-intersticial aguda", ["pielonefrite aguda"]],
  ["N12", "tubulo-intersticial nao especificada se aguda ou cronica", ["pielonefrite"]],
  ["N18.9", "Insuficiencia renal cronica", ["doença renal crônica", "DRC"]],
  ["N39.0", "Infeccao do trato urinario", ["ITU", "infecção urinária"]],
  ["N39.3", "Incontinencia de tensao", ["incontinência urinária de esforço"]],
  ["N40", "Hiperplasia da prostata", ["HPB", "hiperplasia prostática benigna"]],
  ["N45.9", "epididimo-orquite", ["orquiepididimite"]],
  ["N48.4", "Impotencia de origem organica", ["disfunção erétil"]],
  ["N60.1", "Mastopatia cistica difusa", ["alteração fibrocística da mama"]],
  ["N61", "inflamatorios da mama", ["mastite"]],
  ["N64.4", "Mastodinia", ["mastalgia"]],
  ["N73.9", "Doenca inflamatoria", ["DIP", "doença inflamatória pélvica"]],
  ["N76.0", "Vaginite aguda", ["vulvovaginite"]],
  ["N84.0", "Polipo do corpo do utero", ["pólipo endometrial"]],
  ["N92.0", "Menstruacao excessiva", ["menorragia"]],
  ["O24.4", "surge durante a gravidez", ["diabetes gestacional", "DMG"]],
  ["Q21.0", "Comunicacao interventricular", ["CIV", "defeito do septo ventricular"]],
  ["Q53.9", "Testiculo nao-descido", ["criptorquidia"]],
  ["R04.0", "Epistaxis", ["epistaxe", "sangramento nasal"]],
  ["R06.0", "Dispneia", ["falta de ar"]],
  ["R06.2", "Respiracao ofegante", ["sibilância", "chiado no peito"]],
  ["R10.1", "abdome superior", ["epigastralgia"]],
  ["R12", "Pirose", ["azia"]],
  ["R14", "Flatulencia", ["distensão abdominal", "gases"]],
  ["R21", "erupcoes cutaneas", ["exantema"]],
  ["R53", "Mal estar", ["mal-estar"]],
  ["R59.9", "Adenomegalia", ["linfadenomegalia"]],
  ["R73.0", "tolerancia a glicose anormal", ["pré-diabetes"]],
  ["T78.1", "intolerancia alimentar", ["reação adversa a alimentos"]],
  ["T78.3", "Edema angioneurotico", ["angioedema"]],
  ["U07.1", "COVID-19", ["COVID-19", "COVID", "coronavírus"]],
  ["Z00.1", "saude da crianca", ["puericultura"]],
  ["Z30.0", "contracepcao", ["planejamento familiar", "anticoncepção"]],
  ["Z30.1", "dispositivo anticoncepcional", ["DIU", "inserção de DIU"]],
  ["Z36.9", "Rastreamento pre-natal", ["ultrassonografia obstétrica"]],
  ["Z39.2", "pos-parto", ["puerpério", "revisão pós-parto"]],
  ["Z73.0", "Esgotamento", ["burnout", "síndrome de burnout"]],
  ["Z76.0", "prescricao de repeticao", ["renovação de receita"]],
];

const catalog = loadCidCiapCatalog(CID_CIAP_CATALOG_PATH);
const byCode = new Map(catalog.cid10.map((entry) => [entry.code, entry]));

describe("CID-10 search synonyms against the official descriptions (ticket 21)", () => {
  it("places every synonym on the code the review assigned it, and nowhere else", () => {
    const inCatalog = catalog.cid10
      .filter((entry) => entry.synonyms !== undefined)
      .map((entry) => [entry.code, [...(entry.synonyms ?? [])]] as const);
    const reviewed = REVIEWED.map(([code, , synonyms]) => [code, [...synonyms]] as const);

    expect(new Map(inCatalog)).toEqual(new Map(reviewed));
  });

  it.each(REVIEWED.map(([code, term]) => [code, term] as const))(
    "%s: its official description names the concept of its synonyms (%s)",
    (code, term) => {
      const entry = byCode.get(code);
      expect(entry?.active ?? true).toBe(true);
      expect(normalizeSearchText(entry?.descriptionPt ?? "")).toContain(normalizeSearchText(term));
    },
  );
});
