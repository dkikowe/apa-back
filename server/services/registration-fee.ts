import { paymentCategoryLabel } from "../../shared/domain.js";

export const registrationFeeLabel = "Тіркеу ақысы";
const amount = /1\s*600(?:\s*(?:теңге|тенге|тг\.?|₸))?/u.source;
const purpose =
  /(?:т[іи]ркел?у\s+(?:а[қк]ысы|жарнасы|[қк][ұу]ны)|регистрационный\s+взнос)/u
    .source;
const separator = /[\s–—-]*/u.source;
export const registrationFeeName = new RegExp(
  `^\\s*(?:${amount}(?:${separator}${purpose})?|${purpose}(?:${separator}${amount})?)\\s*$`,
  "iu",
);

export function paymentCategoryDisplayName(name: string) {
  return registrationFeeName.test(name) ? registrationFeeLabel : name;
}

export function primaryRegistrationCategory<T extends { name: string }>(
  categories: T[],
) {
  const label = registrationFeeLabel.toLocaleLowerCase("kk-KZ");
  return (
    categories.find(({ name }) => name.toLocaleLowerCase("kk-KZ") === label) ??
    categories.find(({ name }) => registrationFeeName.test(name))
  );
}

export function paymentCategoryDisplay(
  payment: Parameters<typeof paymentCategoryLabel>[0] & {
    paymentCategoryId?: unknown;
  },
  registrationIds?: ReadonlySet<string>,
) {
  if (
    payment.paymentKind === "additional" &&
    !payment.paymentCategoryName?.trim() &&
    registrationIds?.has(String(payment.paymentCategoryId))
  )
    return registrationFeeLabel;
  return paymentCategoryDisplayName(paymentCategoryLabel(payment));
}
