/*
 * Clinical safety badges, re-exported unchanged (spec 05, D2 and D4): a critical value is solid
 * red + octagon + "Crítico", and a priority carries its icon and text, in every screen. Their
 * shape is part of the clinical contract, so the UI kit exposes them but does not restyle them.
 */
export { CriticalBadge } from "@/components/shared/status-badge";
export { PriorityBadge } from "@/components/atendimento/queue/queue-presentation";
