import { Button } from "@/components/ui/button";
import { PencilIcon } from "@/components/ui/icons";
import type { ServicePrice } from "./cashier-types";
import { formatBrl } from "./money-format";

export interface PriceListProps {
  readonly prices: readonly ServicePrice[];
  readonly isAdmin: boolean;
  /** Opens "Registrar pagamento" with this service and its price filled in. */
  readonly onCharge: (price: ServicePrice) => void;
  readonly onEdit: (price: ServicePrice) => void;
}

/** The clinic's service prices: charge one in a click, and (ADMIN) edit it. */
export function PriceList({ prices, isAdmin, onCharge, onEdit }: PriceListProps) {
  return (
    <ul className="-my-2 divide-y divide-neutral-200">
      {prices.map((price) => (
        <li key={price.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-neutral-900">
              <span className={price.isActive ? "" : "text-neutral-600"}>{price.name}</span>
              {price.isActive ? null : (
                <span className="rounded-full border border-neutral-200 bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
                  Inativo
                </span>
              )}
            </p>
            {price.specialtyName === null ? null : (
              <p className="truncate text-xs text-neutral-600">{price.specialtyName}</p>
            )}
          </div>
          <span className="text-sm font-semibold tabular-nums text-neutral-900">
            {formatBrl(price.amountCents)}
          </span>
          <div className="flex items-center gap-1">
            {price.isActive ? (
              <Button
                size="sm"
                onClick={() => {
                  onCharge(price);
                }}
                aria-label={`Cobrar ${price.name}`}
              >
                Cobrar
              </Button>
            ) : null}
            {isAdmin ? (
              <Button
                size="sm"
                variant="ghost"
                icon={<PencilIcon />}
                onClick={() => {
                  onEdit(price);
                }}
                aria-label={`Editar ${price.name}`}
              >
                Editar
              </Button>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
