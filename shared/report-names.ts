import { regionLabel } from "./locations.js";

export const REPORT_TITLES = {
  "mangystau-oblast": "Маңғыстау облысының тіркеу және кіріс есебі",
  "mangystau-district": "Маңғыстау облысының аймақтық тізімі",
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
) {
  const selectedArea = regionalReports.includes(type)
    ? regionLabel(region)
        .replace(/[\\/:*?"<>|]/g, " ")
        .trim()
    : "";
  const area = selectedArea || (type === "members" ? "Маңғыстау облысы" : "");
  return [REPORT_TITLES[type], area, `${year}.xlsx`]
    .filter(Boolean)
    .join(" — ");
}
