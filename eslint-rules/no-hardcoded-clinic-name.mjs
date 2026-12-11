// @ts-check

/**
 * The first clinic's name, in any case, with or without the accent, as words or as the prefix
 * of a file name (`Clínica Chang`, `CLINICA CHANG`, `clinica-chang-caixa.csv`). Fixed internal
 * identifiers such as key-derivation seeds (`clinica-chang:dev-only:…`) are not names anyone reads.
 */
const CLINIC_NAME = /cl[ií]nica\s+chang|cl[ií]nica[-_]chang-/i;

/**
 * Local development bucket names: storage identifiers no one reads, kept so existing local
 * stores stay where they are.
 */
const LOCAL_BUCKET = /^local-clinica-chang-[a-z]+$/;

/** @param {unknown} parent */
function isModuleSource(parent) {
  if (typeof parent !== "object" || parent === null || !("type" in parent)) return false;
  return (
    parent.type === "ImportDeclaration" ||
    parent.type === "ImportExpression" ||
    parent.type === "ExportNamedDeclaration" ||
    parent.type === "ExportAllDeclaration"
  );
}

/** @type {import("eslint").Rule.RuleModule} */
export const noHardcodedClinicName = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Every clinic has its own identity (spec 02): text a patient or a professional reads names the active clinic, or the platform where no clinic applies, never a literal clinic name.",
    },
    schema: [],
    messages: {
      literal:
        "Do not hard-code a clinic's name: use the active clinic's display name (useActiveClinicName, the clinic of the token or of the TenantTx) or getPlatformName() where no clinic applies.",
    },
  },
  create(context) {
    /**
     * @param {import("estree").Node} node
     * @param {string} text
     */
    const check = (node, text) => {
      if (CLINIC_NAME.test(text) && !LOCAL_BUCKET.test(text)) {
        context.report({ node, messageId: "literal" });
      }
    };
    return {
      Literal(node) {
        if (typeof node.value === "string" && !isModuleSource(node.parent)) {
          check(node, node.value);
        }
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw);
      },
      /** @param {import("estree").Node & { value: string }} node */
      JSXText(node) {
        check(node, node.value);
      },
    };
  },
};
