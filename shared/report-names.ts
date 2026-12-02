import { regionLabel } from "./locations.js";

export const MANGYSTAU_LIST_TITLE = "Маңғыстау облысының жалпы тізімі";

export const REPORT_TITLES = {
  "mangystau-oblast": "Маңғыстау облысының кіріс есебі",
  "mangystau-district": "Аудандар мен қалалардың тізімі",
  "event-payments": "Іс-шара төлемдерінің есебі",
  awards: "Марапат қағаздарын толтыруға арналған тізім",
  urshyk: "Республикалық «Ұршық» бірлестігінің есебі",
  international: "Шетел рекорд Гиннеса",
  members: "Қатысушылар тізімі",
  payments: "Қатысушылардың төлемдері",
  income: "Кірістер есебі",
  expense: "Шығыстар есебі",
  financial: "Жалпы қаржы есебі",
} as const;

export type ReportType = keyof typeof REPORT_TITLES;

export const regionalReports: readonly ReportType[] = [
  "mangystau-district",
  "awards",
  "urshyk",
  "international",
  "members",
  "payments",
];

export function reportFilename(
  type: ReportType,
  year: number | string,
  region?: string,
  event?: string,
) {
  const selectedArea = regionalReports.includes(type)
    ? regionLabel(region)
    : "";
  const title =
    type === "members" && !region ? MANGYSTAU_LIST_TITLE : REPORT_TITLES[type];
  const suffix = (type === "event-payments" ? event || "" : selectedArea)
    .replace(/[\\/:*?"<>|]/g, " ")
    .trim();
  return [title, suffix, `${year}.xlsx`].filter(Boolean).join(" — ");
}
