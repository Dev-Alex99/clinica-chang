/**
 * Runs in the browser before the app's code: installs the pt-BR Zod error map, so a schema the
 * client parses (the shared `*-schemas.ts`) never shows Zod's English defaults (qa 06/05).
 */
import "@/lib/validation/zod-pt-br";
