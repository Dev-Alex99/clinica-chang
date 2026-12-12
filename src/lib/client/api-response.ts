import { z } from "zod";

/** What a screen says when an API answer fails its schema: its state is left untouched. */
export const UNEXPECTED_RESPONSE_MESSAGE = "Resposta inesperada do servidor. Recarregue a página.";

/** Free-form JSON object, e.g. a favorite template's `content` or one of its entries. */
export const jsonObjectSchema = z.record(z.unknown());
