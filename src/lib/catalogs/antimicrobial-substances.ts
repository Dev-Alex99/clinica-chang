/**
 * Antimicrobials recognised by their DCB (Denominação Comum Brasileira) anywhere in the
 * prescribed text, so one typed outside the catalog is never printed on a simple
 * prescription (RDC ANVISA nº 471/2021). Pending clinical validation as a whole:
 * conservative, it covers the antibacterials in common outpatient use and every
 * antimicrobial in the catalog.
 */
export const ANTIMICROBIAL_SUBSTANCES: readonly string[] = [
  // Penicilinas
  "amoxicilina",
  "ampicilina",
  "penicilina",
  "benzilpenicilina",
  "fenoximetilpenicilina",
  "oxacilina",
  "piperacilina",
  "clavulanato",
  "sulbactam",
  "tazobactam",
  // Cefalosporinas
  "cefalexina",
  "cefadroxila",
  "cefalotina",
  "cefazolina",
  "cefaclor",
  "cefuroxima",
  "axetilcefuroxima",
  "cefprozila",
  "ceftriaxona",
  "cefotaxima",
  "ceftazidima",
  "cefixima",
  "cefpodoxima",
  "cefepima",
  // Carbapenêmicos e monobactâmicos
  "meropenem",
  "imipenem",
  "ertapenem",
  "aztreonam",
  // Macrolídeos e lincosamidas
  "azitromicina",
  "claritromicina",
  "eritromicina",
  "clindamicina",
  "lincomicina",
  // Quinolonas
  "ciprofloxacino",
  "levofloxacino",
  "moxifloxacino",
  "norfloxacino",
  "ofloxacino",
  "gemifloxacino",
  // Tetraciclinas
  "doxiciclina",
  "minociclina",
  "tetraciclina",
  "limeciclina",
  // Sulfonamidas e outros
  "sulfametoxazol",
  "trimetoprima",
  "sulfadiazina",
  "nitrofurantoina",
  "fosfomicina",
  "metronidazol",
  "secnidazol",
  "tinidazol",
  "linezolida",
  "vancomicina",
  "teicoplanina",
  "rifampicina",
  "cloranfenicol",
  // Aminoglicosídeos e tópicos
  "gentamicina",
  "amicacina",
  "tobramicina",
  "neomicina",
  "bacitracina",
  "mupirocina",
  "acido fusidico",
];
